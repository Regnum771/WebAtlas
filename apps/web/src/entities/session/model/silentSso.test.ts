import { describe, it, expect, afterEach, vi } from 'vitest';
import { checkSilently, shouldCheckSilently, SILENT_AT_KEY, SILENT_INTERVAL_MS, SILENT_OFF_KEY } from './silentSso';

const frameOf = () => document.querySelector('iframe') as HTMLIFrameElement;
const post = (frame: HTMLIFrameElement, data: unknown, origin = window.location.origin) =>
  window.dispatchEvent(new MessageEvent('message', { data, origin, source: frame.contentWindow }));

describe('shouldCheckSilently', () => {
  afterEach(() => sessionStorage.clear());
  it('checks when never checked, not within the interval, again after it, never when turned off', () => {
    expect(shouldCheckSilently(sessionStorage, 10_000_000)).toBe(true);
    sessionStorage.setItem(SILENT_AT_KEY, '10000000');
    expect(shouldCheckSilently(sessionStorage, 10_000_000 + 1_000)).toBe(false);
    expect(shouldCheckSilently(sessionStorage, 10_000_000 + SILENT_INTERVAL_MS)).toBe(true);
    sessionStorage.setItem(SILENT_OFF_KEY, '1');
    expect(shouldCheckSilently(sessionStorage, 10_000_000 + SILENT_INTERVAL_MS)).toBe(false);
  });
});

describe('checkSilently', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  it('runs the silent sign-in in a hidden frame and takes its outcome', async () => {
    window.history.replaceState(null, '', '/du-lieu?x=1');
    const found = checkSilently('/api/auth/oidc/login');
    const frame = frameOf();
    expect(frame.hidden).toBe(true);
    const src = new URL(frame.src);
    expect(src.pathname).toBe('/api/auth/oidc/login');
    expect(src.searchParams.get('silent')).toBe('1');
    expect(src.searchParams.get('returnTo')).toBe('/du-lieu?x=1');
    post(frame, { type: 'webatlas-sso-silent', result: 'ok=1&returnTo=%2Fban-do' });
    expect((await found)?.get('returnTo')).toBe('/ban-do');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('answers null for "no session"', async () => {
    const found = checkSilently('/api/auth/oidc/login');
    post(frameOf(), { type: 'webatlas-sso-silent', result: 'error=no_session' });
    expect(await found).toBeNull();
  });

  it('ignores other origins and other windows, then gives up', async () => {
    vi.useFakeTimers();
    const found = checkSilently('/api/auth/oidc/login');
    const frame = frameOf();
    post(frame, { type: 'webatlas-sso-silent', result: 'ok=1' }, 'https://evil.example');
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'webatlas-sso-silent', result: 'ok=1' }, origin: window.location.origin, source: window,
    }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await found).toBeNull();
  });
});
