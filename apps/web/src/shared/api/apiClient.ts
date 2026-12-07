import { API_BASE_URL } from '../config';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.name = 'ApiError';
  }
}

/**
 * The session is an HttpOnly cookie the API sets at sign-in: no script on the page can read it, and
 * the browser sends it with every request made with `credentials: 'include'`.
 *
 * Every request that changes something also carries this header. The API refuses a cookie-borne
 * write without it: a page on another origin cannot add it, which is what stops cross-site requests.
 */
export const CSRF_HEADER = 'X-WebAtlas-Request';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Whether a request with this method must carry CSRF_HEADER. */
export function needsCsrfHeader(method: string | undefined): boolean {
  return !SAFE_METHODS.has((method ?? 'GET').toUpperCase());
}

let unauthorizedCb: (() => void) | null = null;

export function onUnauthorized(cb: () => void): void {
  unauthorizedCb = cb;
}
/** Runs the app's 401 callback, for requests that cannot go through apiRequest (XHR upload, blob download). */
export function notifyUnauthorized(): void {
  unauthorizedCb?.();
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  // A FormData body needs the browser's own multipart Content-Type (with its boundary).
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (!headers['Content-Type'] && init.body && !isForm) headers['Content-Type'] = 'application/json';
  if (needsCsrfHeader(init.method)) headers[CSRF_HEADER] = '1';

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers, credentials: 'include' });
  } catch (e) {
    throw new ApiError(0, 'NETWORK_ERROR', e instanceof Error ? e.message : 'Network request failed');
  }

  if (res.ok) {
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  let code = 'HTTP_ERROR';
  let message = `Request failed (${res.status})`;
  let details: unknown;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    if (body?.error) {
      code = body.error.code ?? code;
      message = body.error.message ?? message;
      details = body.error.details;
    }
  } catch {
    // non-JSON error body; keep defaults
  }

  if (res.status === 401) notifyUnauthorized();
  throw new ApiError(res.status, code, message, details);
}
