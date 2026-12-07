import type { FastifyInstance, FastifyReply } from 'fastify';
import { loginHandler, meHandler } from './controller';
import { config, oidcConfig, passwordLoginEnabled, type OidcConfig } from '../../config/env';
import { NotFoundError } from '../../errors';
import {
  isSilentState, newLoginState, oidcClient, readCookie, signState, verifyState,
  STATE_COOKIE, STATE_TTL_MS, type OidcClient,
} from './oidc';
import { resolveSsoUser } from './sso';
import { appendCookies, clearSessionCookies, isSecure, readIdToken, sessionCookies } from './session';

const LOGIN_PATH = '/api/auth/oidc/login';
/**
 * Where a silent check (?silent=1, prompt=none) ends: a static page of the web build that hands the
 * result to the app around it (it runs in a hidden frame) instead of the full sign-in page.
 */
const SILENT_PAGE = '/sso-silent.html';
/** The provider's ways of saying "no session, and prompt=none forbids asking". Not errors here. */
const NO_SESSION = new Set(['login_required', 'interaction_required', 'consent_required', 'account_selection_required']);
/**
 * Sign-in starts and returns per client address. Since the public hostname went live, a whole office
 * shares one address (its NAT), and every open tab adds a silent check every few minutes.
 */
const SIGN_IN_RATE = { max: 60, timeWindow: '1 minute' };
const COOKIE_PATH = '/api/auth/oidc';

function stateCookie(value: string, maxAgeS: number, secure: boolean): string {
  return [
    `${STATE_COOKIE}=${encodeURIComponent(value)}`, `Path=${COOKIE_PATH}`, `Max-Age=${maxAgeS}`,
    'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export default async function authRoutes(app: FastifyInstance) {
  // With PASSWORD_LOGIN=off the route answers as if absent, before the body is even validated.
  app.post('/login', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    preHandler: async () => { if (!passwordLoginEnabled()) throw new NotFoundError('Password sign-in is not offered'); },
  }, loginHandler);
  app.get('/me', { preHandler: app.authenticate }, meHandler);

  // Re-read per request so a test (or an operator restart with new env) needs no rebuild of the
  // app; the client is cached per configuration so discovery and keys are fetched once.
  let client: { key: string; c: OidcClient } | null = null;
  const sso = (): { cfg: OidcConfig; c: OidcClient } | null => {
    const cfg = oidcConfig();
    if (!cfg) return null;
    const key = JSON.stringify(cfg);
    if (client?.key !== key) client = { key, c: oidcClient(cfg) };
    return { cfg, c: client.c };
  };

  /**
   * Public: what the sign-in dialog offers. `sso` is null when it is unconfigured or the provider is
   * unreachable; `password` says whether the password form is offered (PASSWORD_LOGIN).
   */
  app.get('/config', async () => {
    const password = passwordLoginEnabled();
    const s = sso();
    if (!s) return { sso: null, password };
    try {
      const endSessionUrl = await s.c.endSessionUrl();
      return { sso: endSessionUrl ? { loginPath: LOGIN_PATH, endSessionUrl } : null, password };
    } catch (e) {
      app.log.warn({ err: e }, 'SSO provider unreachable; it is left out of the sign-in options');
      return { sso: null, password };
    }
  });

  /**
   * Signing out: the session cookies go, and the answer says where to end the Keycloak session too
   * (with the ID token as id_token_hint, which only this cookie still holds). A POST, so the CSRF
   * header guards it like any other write. ?everywhere=1 (signing out started in GeoNode) ends the
   * Keycloak session even without an SSO session here: Keycloak then asks the user to confirm.
   */
  app.post<{ Querystring: { everywhere?: string } }>('/logout', async (req, reply) => {
    const secure = isSecure(req);
    const idToken = readIdToken(req);
    appendCookies(reply, clearSessionCookies(secure));
    reply.header('cache-control', 'no-store');
    let endSessionUrl: string | null = null;
    const s = sso();
    if (s && (idToken || req.query.everywhere === '1')) {
      try {
        const base = await s.c.endSessionUrl();
        if (base) {
          const url = new URL(base);
          if (idToken) url.searchParams.set('id_token_hint', idToken);
          endSessionUrl = url.toString();
        }
      } catch (e) {
        app.log.warn({ err: e }, 'SSO provider unreachable at sign-out; its session ends on its own timeout');
      }
    }
    return { endSessionUrl };
  });

  const handBack = (
    reply: FastifyReply, cfg: OidcConfig, fragment: Record<string, string>, secure: boolean, silent = false,
  ) => {
    reply.header('set-cookie', stateCookie('', 0, secure));
    reply.header('cache-control', 'no-store');
    // The fragment carries only the outcome; the session itself went into an HttpOnly cookie.
    const page = silent ? SILENT_PAGE : '/dang-nhap/xong';
    return reply.redirect(`${cfg.webOrigin}${page}#${new URLSearchParams(fragment).toString()}`, 303);
  };

  app.get<{ Querystring: { returnTo?: string; silent?: string } }>(
    '/oidc/login',
    { config: { rateLimit: SIGN_IN_RATE } },
    async (req, reply) => {
      const s = sso();
      if (!s) return reply.code(404).send({ error: { code: 'SSO_DISABLED', message: 'Single sign-on is not configured' } });
      const silent = req.query.silent === '1';
      const state = newLoginState(req.query.returnTo ?? '/', Date.now(), silent);
      let url: string;
      try {
        url = await s.c.authorizationUrl(state);
      } catch (e) {
        app.log.error({ err: e }, 'SSO provider unreachable');
        return handBack(reply, s.cfg, { error: 'unavailable' }, req.protocol === 'https', silent);
      }
      reply.header('set-cookie', stateCookie(signState(state, config.JWT_SECRET), STATE_TTL_MS / 1000, req.protocol === 'https'));
      reply.header('cache-control', 'no-store');
      return reply.redirect(url, 302);
    },
  );

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/oidc/callback',
    { config: { rateLimit: SIGN_IN_RATE } },
    async (req, reply) => {
      const s = sso();
      if (!s) return reply.code(404).send({ error: { code: 'SSO_DISABLED', message: 'Single sign-on is not configured' } });
      const secure = req.protocol === 'https';
      const saved = verifyState(readCookie(req.headers.cookie, STATE_COOKIE), config.JWT_SECRET);
      // From the cookie, or from the returned state when the cookie is gone: a silent attempt must
      // never end on the full sign-in page inside its hidden frame.
      const silent = saved?.silent === true || isSilentState(req.query.state);
      const back = (fragment: Record<string, string>) => handBack(reply, s.cfg, fragment, secure, silent);
      if (req.query.error) {
        if (silent) return back({ error: NO_SESSION.has(req.query.error) ? 'no_session' : 'failed' });
        return back({ error: req.query.error === 'access_denied' ? 'access_denied' : 'failed' });
      }
      if (!saved || !req.query.state || req.query.state !== saved.state || !req.query.code) {
        return back({ error: 'state' });
      }
      let redeemed;
      try {
        redeemed = await s.c.redeem(req.query.code, saved);
      } catch (e) {
        app.log.error({ err: e }, 'SSO code exchange or ID token check failed');
        return back({ error: 'failed' });
      }
      const result = await resolveSsoUser(app, redeemed.identity);
      if ('refused' in result) return back({ error: result.refused });
      const token = app.jwt.sign({ sub: result.user.id, role: result.user.role });
      appendCookies(reply, sessionCookies(token, redeemed.idToken ?? null, secure));
      return back({ ok: '1', returnTo: saved.returnTo });
    },
  );
}
