import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../../server';
import { getPool } from '../../db/pool';
import { usersRepository } from '../users/repository';
import { hashPassword } from '../../lib/password';

const app = buildApp();
const EMAIL = 'login-test@webatlas.test';
const PW = 'login-pass-123';

beforeAll(async () => {
  await app.ready();
  const repo = usersRepository(getPool());
  const existing = await repo.findByEmailWithHash(EMAIL);
  if (!existing) await repo.insert({ email: EMAIL, password_hash: await hashPassword(PW), full_name: 'Login Test', role: 'admin' });
});
afterAll(async () => {
  await getPool().query('DELETE FROM app.users WHERE email = $1', [EMAIL]);
  await app.close();
});

/** The `name=value` pairs of a reply's Set-Cookie headers, as a browser would send them back. */
function cookiesOf(res: { headers: Record<string, unknown> }): Record<string, { value: string; attrs: string }> {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
  return Object.fromEntries(list.map((c) => {
    const [pair, ...attrs] = c.split(';');
    const i = pair.indexOf('=');
    return [pair.slice(0, i).trim(), { value: decodeURIComponent(pair.slice(i + 1)), attrs: attrs.join(';') }];
  }));
}

async function signIn(): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PW } });
  return `webatlas_session=${cookiesOf(res).webatlas_session.value}`;
}

describe('auth', () => {
  it('logs in into an HttpOnly session cookie; the body carries the user, never the token', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PW } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.token).toBeUndefined();
    expect(body.user.email).toBe(EMAIL);
    expect(body.user.password_hash).toBeUndefined();
    const session = cookiesOf(res).webatlas_session;
    expect(session.value.split('.')).toHaveLength(3);
    expect(session.attrs).toContain('HttpOnly');
    expect(session.attrs).toContain('SameSite=Lax');
    expect(session.attrs).toContain('Path=/');
    expect(session.attrs).toMatch(/Max-Age=\d+/);
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('with PASSWORD_LOGIN=off, the password sign-in is absent and the config says so', async () => {
    process.env.PASSWORD_LOGIN = 'off';
    try {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PW } });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
      // Refused before validation: an empty body is not a 400 that would reveal the route.
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/api/auth/config' })).json().password).toBe(false);
    } finally {
      delete process.env.PASSWORD_LOGIN;
    }
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PW } })).statusCode).toBe(200);
  });
  it('rejects a wrong password with 401', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: 'nope' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('AUTH_ERROR');
  });
  it('GET /api/auth/me returns the current user with the cookie or a Bearer token, 401 without', async () => {
    const cookie = await signIn();
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe(EMAIL);
    // Scripts and services keep the header.
    const token = cookie.split('=')[1];
    const bearer = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
    expect(bearer.json().user.email).toBe(EMAIL);
    const anon = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(anon.statusCode).toBe(401);
  });

  it('a session cookie that no longer verifies is a 401 that also clears it', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: 'webatlas_session=not.a.jwt' } });
    expect(res.statusCode).toBe(401);
    const cleared = cookiesOf(res);
    expect(cleared.webatlas_session.value).toBe('');
    expect(cleared.webatlas_session.attrs).toContain('Max-Age=0');
    expect(cleared.webatlas_idt.attrs).toContain('Max-Age=0');
  });

  it('refuses a write riding on the session cookie without the web app header (CSRF)', async () => {
    const cookie = await signIn();
    const forged = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(forged.statusCode).toBe(403);
    expect(forged.json().error.code).toBe('CSRF');
    // Reads are not affected, and neither are requests without a cookie or with a Bearer header.
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PW } })).statusCode).toBe(200);
    const token = cookie.split('=')[1];
    const bearer = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { authorization: `Bearer ${token}` } });
    expect(bearer.statusCode).toBe(200);
  });

  it('signs out: the session cookies are cleared, and without SSO there is no provider to visit', async () => {
    const cookie = await signIn();
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, 'x-webatlas-request': '1' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ endSessionUrl: null });
    expect(cookiesOf(res).webatlas_session.attrs).toContain('Max-Age=0');
  });
});
