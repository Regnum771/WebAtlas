import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import { buildApp } from '../../server';
import { closePool, getPool } from '../../db/pool';
import { hashPassword } from '../../lib/password';

/**
 * The whole SSO round trip against a fake OIDC provider on a local port: discovery, keys, the
 * token endpoint and an ID token signed for the nonce the API put in the authorization URL.
 */
let app: ReturnType<typeof buildApp>;
let provider: Server;
let issuer = '';
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let jwk: JWK;
/** code -> claims the next token request returns; set by each test. */
const codes = new Map<string, Record<string, unknown>>();
let lastTokenRequest: URLSearchParams | null = null;

const CLIENT = 'webatlas-api';
const SECRET = 'client-secret';
const EMAIL_DOMAIN = '@sso.webatlas.test';
const OIDC_ENV = ['OIDC_ISSUER_URL', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI', 'WEB_ORIGIN', 'OIDC_BACKCHANNEL_URL', 'OIDC_POST_LOGOUT_REDIRECT_URI'] as const;
/** The forwarded headers of every request the provider saw, in order; reset by each test. */
const seenForwarded: (string | undefined)[] = [];

/**
 * The issuer as Keycloak with KC_PROXY_HEADERS=xforwarded computes it: from X-Forwarded-Host and
 * -Proto when the request carries them, else from the address actually dialled.
 */
function issuerFor(req: { headers: Record<string, string | string[] | undefined> }): string {
  const host = req.headers['x-forwarded-host'];
  seenForwarded.push(typeof host === 'string' ? `${req.headers['x-forwarded-proto']}://${host}` : undefined);
  return typeof host === 'string' ? `${req.headers['x-forwarded-proto']}://${host}/realms/test` : issuer;
}

beforeAll(async () => {
  // A developer's apps/api/.env may configure the real Keycloak; every test starts unconfigured.
  for (const k of OIDC_ENV) delete process.env[k];
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

  provider = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', issuer);
    const iss = issuerFor(req);
    res.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/.well-known/openid-configuration')) {
      res.end(JSON.stringify({
        issuer: iss,
        authorization_endpoint: `${iss}/auth`,
        token_endpoint: `${iss}/token`,
        jwks_uri: `${iss}/certs`,
        end_session_endpoint: `${iss}/logout`,
      }));
    } else if (url.pathname.endsWith('/certs')) {
      res.end(JSON.stringify({ keys: [jwk] }));
    } else if (url.pathname.endsWith('/token')) {
      let body = '';
      for await (const chunk of req) body += chunk;
      lastTokenRequest = new URLSearchParams(body);
      const auth = Buffer.from(String(req.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString();
      const claims = codes.get(lastTokenRequest.get('code') ?? '');
      if (auth !== `${CLIENT}:${SECRET}` || !claims) { res.statusCode = 400; res.end('{"error":"invalid_grant"}'); return; }
      const idToken = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(iss).setAudience(CLIENT).setIssuedAt().setExpirationTime('5m')
        .sign(privateKey);
      res.end(JSON.stringify({ id_token: idToken, access_token: 'unused' }));
    } else {
      res.statusCode = 404; res.end('{}');
    }
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', () => r()));
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/realms/test`;

  app = buildApp();
  await app.ready();
});

const setEnv = () => {
  process.env.OIDC_ISSUER_URL = issuer;
  process.env.OIDC_CLIENT_ID = CLIENT;
  process.env.OIDC_CLIENT_SECRET = SECRET;
  process.env.OIDC_REDIRECT_URI = 'http://localhost:3001/api/auth/oidc/callback';
  process.env.WEB_ORIGIN = 'http://localhost:5173';
};

afterEach(async () => {
  for (const k of OIDC_ENV) delete process.env[k];
  codes.clear();
  seenForwarded.length = 0;
  await getPool().query(`DELETE FROM app.users WHERE email LIKE $1`, [`%${EMAIL_DOMAIN}`]);
});

afterAll(async () => {
  await app.close();
  await closePool();
  await new Promise<void>((r) => provider.close(() => r()));
});

/** Starts a sign-in, then returns from the "provider" with a code whose ID token carries `claims`. */
async function roundTrip(claims: Record<string, unknown>, returnTo = '/ban-do') {
  const start = await app.inject({ method: 'GET', url: `/api/auth/oidc/login?returnTo=${encodeURIComponent(returnTo)}` });
  expect(start.statusCode).toBe(302);
  const authorize = new URL(String(start.headers.location));
  const cookie = String(start.headers['set-cookie']).split(';')[0];
  const code = `code-${Math.random()}`;
  codes.set(code, { nonce: authorize.searchParams.get('nonce'), ...claims });
  const back = await app.inject({
    method: 'GET',
    url: `/api/auth/oidc/callback?code=${code}&state=${authorize.searchParams.get('state')}`,
    headers: { cookie },
  });
  expect(back.statusCode).toBe(303);
  const location = new URL(String(back.headers.location));
  return { authorize, location, fragment: new URLSearchParams(location.hash.slice(1)), ...sessionOf(back) };
}

/** The session the callback set: the cookie header a browser sends back, and the ID token cookie. */
function sessionOf(res: { headers: Record<string, unknown> }): { session: string | null; idToken: string | null } {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
  const value = (name: string) => {
    const c = list.find((x) => x.startsWith(`${name}=`));
    const v = c ? decodeURIComponent(c.split(';')[0].slice(name.length + 1)) : '';
    return v === '' ? null : v;
  };
  const token = value('webatlas_session');
  return { session: token ? `webatlas_session=${token}` : null, idToken: value('webatlas_idt') };
}

describe('SSO configuration', () => {
  it('offers no SSO when it is not configured, and the routes are absent', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/auth/config' })).json()).toEqual({ sso: null, password: true });
    expect((await app.inject({ method: 'GET', url: '/api/auth/oidc/login' })).statusCode).toBe(404);
  });

  it('offers SSO with the provider sign-out returning to the web app', async () => {
    setEnv();
    const { sso } = (await app.inject({ method: 'GET', url: '/api/auth/config' })).json();
    expect(sso.loginPath).toBe('/api/auth/oidc/login');
    const end = new URL(sso.endSessionUrl);
    expect(end.origin + end.pathname).toBe(`${issuer}/logout`);
    expect(end.searchParams.get('client_id')).toBe(CLIENT);
    expect(end.searchParams.get('post_logout_redirect_uri')).toBe('http://localhost:5173/');
  });

  it('offers no SSO while the provider is unreachable', async () => {
    setEnv();
    process.env.OIDC_ISSUER_URL = 'http://127.0.0.1:1/realms/none';
    expect((await app.inject({ method: 'GET', url: '/api/auth/config' })).json()).toEqual({ sso: null, password: true });
  });
});

describe('SSO back channel', () => {
  const PUBLIC = 'https://webatlas.example.test/realms/test';

  it('signs in through the internal address while browsers and tokens keep the public issuer', async () => {
    setEnv();
    process.env.OIDC_ISSUER_URL = PUBLIC;
    process.env.OIDC_BACKCHANNEL_URL = issuer; // the provider's real address stands in for keycloak:8080

    const { authorize, session } = await roundTrip({ sub: 'sub-bc', email: `bc${EMAIL_DOMAIN}`, email_verified: true });
    // The browser is sent to the public address, never to the internal one.
    expect(authorize.origin + authorize.pathname).toBe(`${PUBLIC}/auth`);
    expect(session).toBeTruthy();
    // Every server-to-server call (discovery, token, keys) reached the provider, saying which public address it serves.
    expect(seenForwarded.length).toBeGreaterThanOrEqual(3);
    expect(seenForwarded.every((f) => f === 'https://webatlas.example.test')).toBe(true);
  });

  it('without a back channel, calls the issuer directly and sends no forwarded headers', async () => {
    setEnv();
    await roundTrip({ sub: 'sub-direct', email: `direct${EMAIL_DOMAIN}`, email_verified: true });
    expect(seenForwarded.length).toBeGreaterThanOrEqual(3);
    expect(seenForwarded.every((f) => f === undefined)).toBe(true);
  });
});

describe('SSO round trip', () => {
  it('sends the browser to the provider with PKCE, state and nonce in a signed HttpOnly cookie', async () => {
    setEnv();
    const start = await app.inject({ method: 'GET', url: '/api/auth/oidc/login?returnTo=/ban-do' });
    const authorize = new URL(String(start.headers.location));
    expect(authorize.origin + authorize.pathname).toBe(`${issuer}/auth`);
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('scope')).toBe('openid email profile');
    const cookie = String(start.headers['set-cookie']);
    expect(cookie).toMatch(/^webatlas_oidc=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/api/auth/oidc');
  });

  it('creates a reader on a first sign-in into an HttpOnly session cookie; the fragment carries no token', async () => {
    setEnv();
    const email = `moi${EMAIL_DOMAIN}`;
    const { location, fragment, session, idToken } = await roundTrip({ sub: 'sub-new', email, email_verified: true, name: 'Người Mới' });
    expect(location.origin + location.pathname).toBe('http://localhost:5173/dang-nhap/xong');
    expect(fragment.get('ok')).toBe('1');
    expect(fragment.get('returnTo')).toBe('/ban-do');
    expect(fragment.get('token')).toBeNull();
    expect(fragment.get('id_token')).toBeNull();
    expect(idToken).toBeTruthy();
    expect(lastTokenRequest?.get('code_verifier')).toBeTruthy();
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: String(session) } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({ email, role: 'viewer', isAdmin: false });
    const { rows } = await getPool().query(`SELECT oidc_subject, password_hash, full_name FROM app.users WHERE email = $1`, [email]);
    expect(rows[0]).toEqual({ oidc_subject: 'sub-new', password_hash: null, full_name: 'Người Mới' });
  });

  it('an SSO-only account cannot use the password sign-in', async () => {
    setEnv();
    const email = `chi-sso${EMAIL_DOMAIN}`;
    await roundTrip({ sub: 'sub-only', email, email_verified: true });
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'anything' } });
    expect(res.statusCode).toBe(401);
  });

  it('links an existing account by verified email, case-insensitively, and keeps its role', async () => {
    setEnv();
    const email = `co-san${EMAIL_DOMAIN}`;
    await getPool().query(
      `INSERT INTO app.users (email, password_hash, full_name, role) VALUES ($1, $2, 'Có Sẵn', 'admin')`,
      [email, await hashPassword('pw-123456')],
    );
    const { session } = await roundTrip({ sub: 'sub-link', email: email.toUpperCase(), email_verified: true });
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: String(session) } });
    expect(me.json().user).toMatchObject({ email, role: 'admin' });
    const again = await roundTrip({ sub: 'sub-link', email: 'changed-at-provider@x.test', email_verified: true });
    expect(again.session).toBeTruthy();
  });

  it('refuses to link by an unverified email', async () => {
    setEnv();
    const email = `chua-xac-minh${EMAIL_DOMAIN}`;
    await getPool().query(`INSERT INTO app.users (email, password_hash, role) VALUES ($1, $2, 'admin')`, [email, await hashPassword('pw-123456')]);
    const { fragment, session } = await roundTrip({ sub: 'sub-attacker', email, email_verified: false });
    expect(fragment.get('error')).toBe('email');
    expect(session).toBeNull();
  });

  it('refuses an email already linked to another subject, and a deactivated account', async () => {
    setEnv();
    const email = `da-gan${EMAIL_DOMAIN}`;
    await roundTrip({ sub: 'sub-first', email, email_verified: true });
    expect((await roundTrip({ sub: 'sub-second', email, email_verified: true })).fragment.get('error')).toBe('conflict');
    await getPool().query(`UPDATE app.users SET is_active = false WHERE email = $1`, [email]);
    expect((await roundTrip({ sub: 'sub-first', email, email_verified: true })).fragment.get('error')).toBe('inactive');
  });

  it('refuses a callback without the matching state cookie', async () => {
    setEnv();
    const start = await app.inject({ method: 'GET', url: '/api/auth/oidc/login' });
    const state = new URL(String(start.headers.location)).searchParams.get('state');
    const noCookie = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?code=x&state=${state}` });
    expect(new URLSearchParams(new URL(String(noCookie.headers.location)).hash.slice(1)).get('error')).toBe('state');
    const cookie = String(start.headers['set-cookie']).split(';')[0];
    const wrong = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?code=x&state=other`, headers: { cookie } });
    expect(new URLSearchParams(new URL(String(wrong.headers.location)).hash.slice(1)).get('error')).toBe('state');
  });

  it('refuses an ID token minted for another sign-in (nonce mismatch)', async () => {
    setEnv();
    const { fragment } = await roundTrip({ sub: 'sub-replay', email: `replay${EMAIL_DOMAIN}`, email_verified: true, nonce: 'stolen' });
    expect(fragment.get('error')).toBe('failed');
  });

  it('passes on the provider refusing, and never returns off-site', async () => {
    setEnv();
    const start = await app.inject({ method: 'GET', url: '/api/auth/oidc/login?returnTo=https://evil.example/' });
    const cookie = String(start.headers['set-cookie']).split(';')[0];
    const state = new URL(String(start.headers.location)).searchParams.get('state');
    const denied = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?error=access_denied&state=${state}`, headers: { cookie } });
    expect(new URLSearchParams(new URL(String(denied.headers.location)).hash.slice(1)).get('error')).toBe('access_denied');
    const { fragment } = await roundTrip({ sub: 'sub-off', email: `off${EMAIL_DOMAIN}`, email_verified: true }, 'https://evil.example/');
    expect(fragment.get('returnTo')).toBe('/');
  });
});

describe('SSO sign-out', () => {
  it('clears the session and ends the provider session with the ID token as hint', async () => {
    setEnv();
    const { session, idToken } = await roundTrip({ sub: 'sub-out', email: `out${EMAIL_DOMAIN}`, email_verified: true });
    const cookie = `${session}; webatlas_idt=${encodeURIComponent(String(idToken))}`;
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, 'x-webatlas-request': '1' } });
    expect(res.statusCode).toBe(200);
    const end = new URL(res.json().endSessionUrl);
    expect(end.origin + end.pathname).toBe(`${issuer}/logout`);
    expect(end.searchParams.get('id_token_hint')).toBe(idToken);
    expect(end.searchParams.get('post_logout_redirect_uri')).toBe('http://localhost:5173/');
    expect(sessionOf(res)).toEqual({ session: null, idToken: null });
  });

  it('returns through OIDC_POST_LOGOUT_REDIRECT_URI when set (GeoNode sharing the origin)', async () => {
    setEnv();
    process.env.OIDC_POST_LOGOUT_REDIRECT_URI = 'http://localhost:5173/catalogue/account/logout/?next=/';
    const { session, idToken } = await roundTrip({ sub: 'sub-out2', email: `out2${EMAIL_DOMAIN}`, email_verified: true });
    const cookie = `${session}; webatlas_idt=${encodeURIComponent(String(idToken))}`;
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, 'x-webatlas-request': '1' } });
    expect(new URL(res.json().endSessionUrl).searchParams.get('post_logout_redirect_uri'))
      .toBe('http://localhost:5173/catalogue/account/logout/?next=/');
  });

  it('without an SSO session here, ends the provider session only when asked to sign out everywhere', async () => {
    setEnv();
    const plain = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { 'x-webatlas-request': '1' } });
    expect(plain.json()).toEqual({ endSessionUrl: null });
    const everywhere = await app.inject({ method: 'POST', url: '/api/auth/logout?everywhere=1', headers: { 'x-webatlas-request': '1' } });
    const end = new URL(everywhere.json().endSessionUrl);
    expect(end.origin + end.pathname).toBe(`${issuer}/logout`);
    expect(end.searchParams.get('id_token_hint')).toBeNull();
    expect(end.searchParams.get('client_id')).toBe(CLIENT);
  });
});

describe('silent sign-in (prompt=none)', () => {
  async function silentStart(returnTo = '/ban-do') {
    setEnv();
    const start = await app.inject({ method: 'GET', url: `/api/auth/oidc/login?silent=1&returnTo=${encodeURIComponent(returnTo)}` });
    expect(start.statusCode).toBe(302);
    const authorize = new URL(String(start.headers.location));
    const cookie = String(start.headers['set-cookie']).split(';')[0];
    return { authorize, cookie, state: String(authorize.searchParams.get('state')) };
  }
  const fragmentOf = (res: { headers: Record<string, unknown> }) => {
    const location = new URL(String(res.headers.location));
    return { page: location.pathname, fragment: new URLSearchParams(location.hash.slice(1)) };
  };

  it('asks the provider not to show anything', async () => {
    const { authorize, state } = await silentStart();
    expect(authorize.searchParams.get('prompt')).toBe('none');
    expect(state.startsWith('s.')).toBe(true);
    const normal = new URL(String((await app.inject({ method: 'GET', url: '/api/auth/oidc/login' })).headers.location));
    expect(normal.searchParams.get('prompt')).toBeNull();
  });

  it('returns "no session" quietly to the silent page, not the sign-in page', async () => {
    const { cookie, state } = await silentStart();
    const res = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?error=login_required&state=${state}`, headers: { cookie } });
    expect(res.statusCode).toBe(303);
    const { page, fragment } = fragmentOf(res);
    expect(page).toBe('/sso-silent.html');
    expect(fragment.get('error')).toBe('no_session');
    expect(fragment.get('ok')).toBeNull();
    expect(sessionOf(res).session).toBeNull();
  });

  it('stays on the silent page when the state cookie is gone', async () => {
    const { state } = await silentStart();
    const res = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?error=login_required&state=${state}` });
    expect(fragmentOf(res).page).toBe('/sso-silent.html');
  });

  it('signs in through the silent page when the provider has a session', async () => {
    const { authorize, cookie, state } = await silentStart('/du-lieu');
    const code = `code-${Math.random()}`;
    codes.set(code, { nonce: authorize.searchParams.get('nonce'), sub: 'sub-silent', email: `silent${EMAIL_DOMAIN}`, email_verified: true });
    const res = await app.inject({ method: 'GET', url: `/api/auth/oidc/callback?code=${code}&state=${state}`, headers: { cookie } });
    const { page, fragment } = fragmentOf(res);
    expect(page).toBe('/sso-silent.html');
    expect(fragment.get('ok')).toBe('1');
    expect(fragment.get('token')).toBeNull();
    expect(fragment.get('returnTo')).toBe('/du-lieu');
    expect(sessionOf(res).session).toBeTruthy();
  });
});
