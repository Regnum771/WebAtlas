import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config/env';
import { AuthError, ForbiddenError } from '../errors';
import { usersRepository } from '../modules/users/repository';
import { loadGrants } from '../authz/grants';
import { appendCookies, clearSessionCookies, isCrossSiteWrite, isSecure, readSessionToken } from '../modules/auth/session';

/** The token a request carries: a Bearer header (scripts, services, tests) or the session cookie. */
function tokenOf(request: FastifyRequest): { token: string; fromCookie: boolean } | null {
  const header = request.headers.authorization;
  if (header) return { token: header.replace(/^Bearer\s+/i, ''), fromCookie: false };
  const cookie = readSessionToken(request);
  return cookie ? { token: cookie, fromCookie: true } : null;
}

export default fp(async (app) => {
  await app.register(jwt, { secret: config.JWT_SECRET, sign: { expiresIn: config.JWT_EXPIRES_IN } });

  // Before any route: a write that rides on the session cookie must come from the web app itself.
  app.addHook('onRequest', async (request) => {
    if (isCrossSiteWrite(request)) {
      throw new ForbiddenError('Yêu cầu không đến từ ứng dụng WebATLAS.', 'CSRF');
    }
  });

  async function verify(request: FastifyRequest, reply: FastifyReply, found: { token: string; fromCookie: boolean }) {
    // A cookie that no longer works is dropped, so the browser stops sending it and reads as signed out.
    const refuse = (message: string) => {
      if (found.fromCookie) appendCookies(reply, clearSessionCookies(isSecure(request)));
      return new AuthError(message);
    };
    let payload: { sub: string };
    try {
      payload = app.jwt.verify<{ sub: string }>(found.token);
    } catch {
      throw refuse('Invalid or expired token');
    }
    const user = await usersRepository(app.pg).findByIdForAuth(payload.sub);
    if (!user || !user.is_active) throw refuse('User not found or inactive');
    // Grants are re-read on every request, so a revoked membership applies at once.
    const grants = await loadGrants(app.pg, user.id);
    request.currentUser = {
      id: user.id, email: user.email, role: user.role, isAdmin: user.role === 'admin', grants,
      oidcSubject: user.oidc_subject,
    };
  }

  app.decorate('authenticate', async (request, reply) => {
    const found = tokenOf(request);
    if (!found) throw new AuthError('Invalid or expired token');
    await verify(request, reply, found);
  });

  // Public routes that show more to a signed-in caller: no token is anonymous, a token that does
  // not verify is still a 401 (a stale session must not silently read as public; the web app then
  // signs out, and a stale cookie is cleared with that 401).
  app.decorate('authenticateOptional', async (request, reply) => {
    const found = tokenOf(request);
    if (!found) return;
    await verify(request, reply, found);
  });
});
