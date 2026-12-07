import { API_BASE_URL } from '../../../shared/config';

/**
 * Sign in once: when someone opens WebATLAS signed out, a hidden frame asks Keycloak, without showing
 * anything (prompt=none), whether they already have a session there (from GeoNode, Dagster or another
 * tab). If so the API sets the WebATLAS session cookie in that frame; if not, nothing happens.
 *
 * The frame runs the API's /api/auth/oidc/login?silent=1 and ends on /sso-silent.html, which posts the
 * result to this window (same origin only).
 */

/** When the last check ran (epoch ms), per tab: at most one every INTERVAL_MS. */
export const SILENT_AT_KEY = 'webatlas.ssoSilentAt';
/** Set by signing out: no silent sign-in in this tab until the user signs in again. */
export const SILENT_OFF_KEY = 'webatlas.ssoSilentOff';
export const SILENT_INTERVAL_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

export function shouldCheckSilently(storage: Storage = sessionStorage, now = Date.now()): boolean {
  if (storage.getItem(SILENT_OFF_KEY)) return false;
  return now - Number(storage.getItem(SILENT_AT_KEY) ?? 0) >= SILENT_INTERVAL_MS;
}

/** Resolves with the callback's parameters (ok, returnTo) once the API has set the session cookie, else null. */
export function checkSilently(loginPath: string, win: Window = window): Promise<URLSearchParams | null> {
  return new Promise((resolve) => {
    const doc = win.document;
    const frame = doc.createElement('iframe');
    frame.hidden = true;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.title = 'Đăng nhập một lần';

    let done = false;
    const finish = (result: URLSearchParams | null) => {
      if (done) return;
      done = true;
      win.removeEventListener('message', onMessage);
      win.clearTimeout(timer);
      frame.remove();
      resolve(result);
    };
    function onMessage(e: MessageEvent) {
      if (e.origin !== win.location.origin || e.source !== frame.contentWindow) return;
      const data = e.data as { type?: unknown; result?: unknown } | null;
      if (!data || data.type !== 'webatlas-sso-silent' || typeof data.result !== 'string') return;
      const params = new URLSearchParams(data.result);
      finish(params.get('ok') === '1' ? params : null);
    }
    win.addEventListener('message', onMessage);
    const timer = win.setTimeout(() => finish(null), TIMEOUT_MS);

    const url = new URL(`${API_BASE_URL}${loginPath}`, win.location.origin);
    url.searchParams.set('silent', '1');
    url.searchParams.set('returnTo', win.location.pathname + win.location.search);
    frame.src = url.toString();
    doc.body.appendChild(frame);
  });
}
