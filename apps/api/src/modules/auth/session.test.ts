import { describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import {
  clearSessionCookies, isCrossSiteWrite, readIdToken, readSessionToken, secondsLeft, sessionCookies,
} from './session';

const req = (protocol: 'http' | 'https', headers: Record<string, string>, method = 'GET') =>
  ({ protocol, headers, method }) as unknown as FastifyRequest;

/** A JWT-shaped string whose payload expires `inS` seconds from now (the signature is not read). */
const jwtExpiringIn = (inS: number) =>
  `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + inS })).toString('base64url')}.s`;

describe('session cookies', () => {
  it('over HTTPS: __Host- names, Secure, HttpOnly, SameSite=Lax, Path=/, as long as the token lives', () => {
    const [session, idt] = sessionCookies(jwtExpiringIn(3600), 'id.token.value', true);
    expect(session).toMatch(/^__Host-webatlas_session=h\./);
    expect(idt).toMatch(/^__Host-webatlas_idt=id\.token\.value;/);
    for (const c of [session, idt]) {
      expect(c).toContain('; Secure');
      expect(c).toContain('; HttpOnly');
      expect(c).toContain('; SameSite=Lax');
      expect(c).toContain('; Path=/');
      expect(c).not.toContain('Domain=');
      expect(Number(/Max-Age=(\d+)/.exec(c)?.[1])).toBeGreaterThan(3590);
    }
  });

  it('over plain HTTP (local development): plain names, no Secure', () => {
    const [session] = sessionCookies(jwtExpiringIn(60), null, false);
    expect(session).toMatch(/^webatlas_session=/);
    expect(session).not.toContain('Secure');
  });

  it('a sign-in without an ID token clears any old one', () => {
    const [, idt] = sessionCookies(jwtExpiringIn(60), null, true);
    expect(idt).toMatch(/^__Host-webatlas_idt=;.*Max-Age=0/);
  });

  it('clearing expires both cookies', () => {
    for (const c of clearSessionCookies(true)) expect(c).toMatch(/^__Host-webatlas_\w+=;.*Max-Age=0/);
  });

  it('over HTTPS reads only the __Host- cookie, so a sibling site cannot plant a session', () => {
    const planted = req('https', { cookie: 'webatlas_session=planted; webatlas_idt=planted' });
    expect(readSessionToken(planted)).toBeUndefined();
    expect(readIdToken(planted)).toBeUndefined();
    const real = req('https', { cookie: 'webatlas_session=planted; __Host-webatlas_session=real' });
    expect(readSessionToken(real)).toBe('real');
  });

  it('secondsLeft is 0 for anything that is not a JWT with exp', () => {
    expect(secondsLeft('garbage')).toBe(0);
    expect(secondsLeft(jwtExpiringIn(-10))).toBeLessThan(0);
  });
});

describe('CSRF rule', () => {
  const withCookie = { cookie: 'webatlas_session=t' };
  it('a cookie-borne write needs the web app header', () => {
    expect(isCrossSiteWrite(req('http', withCookie, 'POST'))).toBe(true);
    expect(isCrossSiteWrite(req('http', withCookie, 'DELETE'))).toBe(true);
    expect(isCrossSiteWrite(req('http', { ...withCookie, 'x-webatlas-request': '1' }, 'PUT'))).toBe(false);
  });
  it('reads, cookie-less requests and Bearer requests are not cookie-borne writes', () => {
    expect(isCrossSiteWrite(req('http', withCookie, 'GET'))).toBe(false);
    expect(isCrossSiteWrite(req('http', {}, 'POST'))).toBe(false);
    expect(isCrossSiteWrite(req('http', { ...withCookie, authorization: 'Bearer x' }, 'PATCH'))).toBe(false);
  });
});
