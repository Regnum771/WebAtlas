import { describe, it, expect, beforeEach, vi } from 'vitest';
import { apiRequest, ApiError, onUnauthorized } from './apiClient';

function mockFetchOnce(status: number, body: unknown, ok = status >= 200 && status < 300) {
  return vi.fn().mockResolvedValue({
    ok, status,
    json: async () => body,
  } as Response);
}

describe('apiClient', () => {
  beforeEach(() => { vi.unstubAllGlobals(); });

  it('sends the session cookie, never a token, and returns parsed JSON on 2xx', async () => {
    const fetchMock = mockFetchOnce(200, { user: { id: '1' } });
    vi.stubGlobal('fetch', fetchMock);
    const data = await apiRequest<{ user: { id: string } }>('/api/auth/me');
    expect(data.user.id).toBe('1');
    const [, init] = fetchMock.mock.calls[0];
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    // A read needs no CSRF header (and so no CORS preflight in development).
    expect((init.headers as Record<string, string>)['X-WebAtlas-Request']).toBeUndefined();
  });

  it('marks every write as coming from the web app (CSRF header)', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const fetchMock = mockFetchOnce(200, {});
      vi.stubGlobal('fetch', fetchMock);
      await apiRequest('/x', { method });
      const [, init] = fetchMock.mock.calls[0];
      expect((init.headers as Record<string, string>)['X-WebAtlas-Request']).toBe('1');
    }
  });

  it('maps the error envelope to ApiError on non-2xx', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(400, { error: { code: 'VALIDATION_ERROR', message: 'bad' } }));
    await expect(apiRequest('/x')).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: 'bad' });
    await expect(apiRequest('/x')).rejects.toBeInstanceOf(ApiError);
  });

  it('invokes the unauthorized callback on 401 (and throws)', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(401, { error: { code: 'AUTH_ERROR', message: 'nope' } }));
    const cb = vi.fn();
    onUnauthorized(cb);
    await expect(apiRequest('/x')).rejects.toMatchObject({ status: 401 });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('does NOT invoke the unauthorized callback on 403', async () => {
    vi.stubGlobal('fetch', mockFetchOnce(403, { error: { code: 'FORBIDDEN', message: 'no role' } }));
    const cb = vi.fn();
    onUnauthorized(cb);
    await expect(apiRequest('/x')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(cb).not.toHaveBeenCalled();
  });

  it('maps a network failure to NETWORK_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed to fetch')));
    await expect(apiRequest('/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});

describe('apiClient FormData', () => {
  it('a FormData body is sent without a JSON content type', async () => {
    const fetchMock = mockFetchOnce(200, {});
    vi.stubGlobal('fetch', fetchMock);
    const body = new FormData();
    body.append('file', new Blob(['x']), 'a.txt');
    await apiRequest('/x', { method: 'POST', body });
    const [, init] = fetchMock.mock.calls[0];
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });
});
