import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, onUnauthorized } from '../../../shared/api/apiClient';
import { uploadFile, downloadJobFile, saveBlob, REVOKE_DELAY_MS } from './transfer';

class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = '';
  method = '';
  url = '';
  headers: Record<string, string> = {};
  withCredentials = false;
  body: unknown;
  aborted = false;
  constructor() { FakeXhr.last = this; }
  open(m: string, u: string) { this.method = m; this.url = u; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  send(b: unknown) { this.body = b; }
  abort() { this.aborted = true; this.onabort?.(); }
}

describe('uploadFile', () => {
  beforeEach(() => { vi.stubGlobal('XMLHttpRequest', FakeXhr); });

  it('reports progress, resolves the upload, and an abort rejects with ABORTED', async () => {
    const file = new File(['abc'], 'a.zip');
    const progress = vi.fn();
    const p = uploadFile(file, progress, new AbortController().signal);
    const xhr = FakeXhr.last;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toMatch(/\/api\/workspace\/uploads$/);
    // The session cookie goes with it, marked as the web app's own write; no token.
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.headers['X-WebAtlas-Request']).toBe('1');
    expect(xhr.headers.Authorization).toBeUndefined();
    expect((xhr.body as FormData).get('file')).toBeInstanceOf(File);
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    expect(progress).toHaveBeenCalledWith(0.25);
    xhr.status = 201;
    xhr.responseText = JSON.stringify({ upload: { id: 'u1', originalName: 'a.zip', sizeBytes: 3, createdAt: 'x' } });
    xhr.onload?.();
    await expect(p).resolves.toMatchObject({ id: 'u1' });

    const ac = new AbortController();
    const p2 = uploadFile(file, vi.fn(), ac.signal);
    ac.abort();
    await expect(p2).rejects.toMatchObject({ status: 0, code: 'ABORTED' });
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it('rejects with an ApiError built from the error body', async () => {
    const p = uploadFile(new File(['a'], 'a.zip'), vi.fn(), new AbortController().signal);
    const xhr = FakeXhr.last;
    xhr.status = 413;
    xhr.responseText = JSON.stringify({ error: { code: 'QUOTA', message: 'Hết dung lượng.' } });
    xhr.onload?.();
    await expect(p).rejects.toBeInstanceOf(ApiError);
    await expect(p).rejects.toMatchObject({ status: 413, code: 'QUOTA', message: 'Hết dung lượng.' });
  });

  it('a 401 calls the app unauthorized callback, as apiRequest does', async () => {
    const cb = vi.fn();
    onUnauthorized(cb);
    const p = uploadFile(new File(['a'], 'a.zip'), vi.fn(), new AbortController().signal);
    const xhr = FakeXhr.last;
    xhr.status = 401;
    xhr.responseText = JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Phiên đăng nhập đã hết hạn.' } });
    xhr.onload?.();
    await expect(p).rejects.toMatchObject({ status: 401 });
    expect(cb).toHaveBeenCalledTimes(1);
    // Any other refusal leaves the session alone.
    cb.mockClear();
    const p2 = uploadFile(new File(['a'], 'a.zip'), vi.fn(), new AbortController().signal);
    FakeXhr.last.status = 413;
    FakeXhr.last.onload?.();
    await expect(p2).rejects.toMatchObject({ status: 413 });
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('downloadJobFile', () => {
  it('sends the session cookie and reads filename* from Content-Disposition', async () => {
    const blob = new Blob(['x']);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      headers: new Headers({ 'Content-Disposition': "attachment; filename*=UTF-8''B%E1%BA%A3n%20%C4%91%E1%BB%93.gpkg" }),
      blob: async () => blob,
    });
    vi.stubGlobal('fetch', fetchMock);
    const r = await downloadJobFile('j1');
    expect(r.filename).toBe('Bản đồ.gpkg');
    expect(r.blob).toBe(blob);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/workspace\/jobs\/j1\/download$/);
    expect(init.credentials).toBe('include');
    expect(init.headers).toBeUndefined();
  });

  it('falls back to filename="…" and then to ban-do', async () => {
    const mk = (cd: string | null) => vi.fn().mockResolvedValue({
      ok: true, status: 200, headers: new Headers(cd ? { 'Content-Disposition': cd } : {}), blob: async () => new Blob(),
    });
    vi.stubGlobal('fetch', mk('attachment; filename="x.zip"'));
    expect((await downloadJobFile('j')).filename).toBe('x.zip');
    vi.stubGlobal('fetch', mk(null));
    expect((await downloadJobFile('j')).filename).toBe('ban-do');
  });

  it('a 401 calls the app unauthorized callback, as apiRequest does', async () => {
    const cb = vi.fn();
    onUnauthorized(cb);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 401, headers: new Headers(),
      text: async () => JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Phiên đăng nhập đã hết hạn.' } }),
    }));
    await expect(downloadJobFile('j')).rejects.toMatchObject({ status: 401, message: 'Phiên đăng nhập đã hết hạn.' });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('saveBlob', () => {
  // jsdom has no object URLs: put stand-ins on URL and take them off again.
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clicks a download link and revokes its URL only later', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const blob = new Blob(['x']);
    saveBlob(blob, 'lu.gpkg');
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledTimes(1);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('lu.gpkg');
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REVOKE_DELAY_MS);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });
});
