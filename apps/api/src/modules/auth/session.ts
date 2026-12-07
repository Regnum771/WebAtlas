import type { FastifyReply, FastifyRequest } from 'fastify';
import { readCookie } from './oidc';

/**
 * The browser session: the WebATLAS token in an HttpOnly cookie, out of reach of any script on the
 * page (GeoNode shares the origin under /catalogue/). Scripts, tests and services still send it as a
 * Bearer header.
 *
 * Over HTTPS the names carry the __Host- prefix: Secure, Path=/ and no Domain are then enforced by the
 * browser, so no other site under datasphere.id.vn (id.vn is a public suffix, so they are all one
 * "site") can plant a session cookie of its own here. Plain HTTP (local development) cannot set a
 * Secure cookie, so it uses the plain names and never reads the prefixed ones, nor the reverse.
 */
export const SESSION_COOKIE = { secure: '__Host-webatlas_session', plain: 'webatlas_session' } as const;
/** The SSO ID token, kept only as id_token_hint for ending the Keycloak session on sign-out. */
export const ID_TOKEN_COOKIE = { secure: '__Host-webatlas_idt', plain: 'webatlas_idt' } as const;

/**
 * Sent by the web app on every request that changes something. A page on another origin cannot add a
 * custom header without a CORS preflight, which only WEB_ORIGIN passes; SameSite=Lax alone would let
 * any site under datasphere.id.vn post with the cookie.
 */
export const CSRF_HEADER = 'x-webatlas-request';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const isSecure = (req: FastifyRequest): boolean => req.protocol === 'https';

function cookie(name: string, value: string, maxAgeS: number, secure: boolean): string {
  return [
    `${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${Math.max(0, Math.floor(maxAgeS))}`,
    'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Seconds until the JWT's exp claim; the cookie lives exactly as long as the token. */
export function secondsLeft(token: string, now = Date.now()): number {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp - Math.floor(now / 1000) : 0;
  } catch {
    return 0;
  }
}

/** Set-Cookie values that start a session (and keep the ID token when SSO gave one). */
export function sessionCookies(token: string, idToken: string | null, secure: boolean): string[] {
  const maxAge = secondsLeft(token);
  const name = secure ? 'secure' : 'plain';
  return [
    cookie(SESSION_COOKIE[name], token, maxAge, secure),
    idToken ? cookie(ID_TOKEN_COOKIE[name], idToken, maxAge, secure) : cookie(ID_TOKEN_COOKIE[name], '', 0, secure),
  ];
}

/** Set-Cookie values that end the session. */
export function clearSessionCookies(secure: boolean): string[] {
  const name = secure ? 'secure' : 'plain';
  return [cookie(SESSION_COOKIE[name], '', 0, secure), cookie(ID_TOKEN_COOKIE[name], '', 0, secure)];
}

export function readSessionToken(req: FastifyRequest): string | undefined {
  return readCookie(req.headers.cookie, SESSION_COOKIE[isSecure(req) ? 'secure' : 'plain']) || undefined;
}

export function readIdToken(req: FastifyRequest): string | undefined {
  return readCookie(req.headers.cookie, ID_TOKEN_COOKIE[isSecure(req) ? 'secure' : 'plain']) || undefined;
}

/** Adds Set-Cookie values to a reply; Fastify appends to any already set (the OIDC state cookie). */
export function appendCookies(reply: FastifyReply, values: string[]): void {
  reply.header('set-cookie', values);
}

/**
 * Whether a request rides on the session cookie to change something without the web app's header.
 * Requests with a Bearer header are not cookie-borne: a browser never adds that header on its own.
 */
export function isCrossSiteWrite(req: FastifyRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return false;
  if (req.headers.authorization) return false;
  if (!readSessionToken(req)) return false;
  return req.headers[CSRF_HEADER] !== '1';
}
