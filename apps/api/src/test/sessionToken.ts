/**
 * The WebATLAS token a sign-in reply set in its session cookie. Tests send it back as a Bearer header,
 * the way scripts and services do; the browser sends the cookie instead.
 */
export function sessionTokenOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
  const cookie = list.find((c) => /^(?:__Host-)?webatlas_session=[^;]/.test(c));
  if (!cookie) throw new Error('the reply set no session cookie');
  return decodeURIComponent(cookie.split(';')[0].split('=').slice(1).join('='));
}
