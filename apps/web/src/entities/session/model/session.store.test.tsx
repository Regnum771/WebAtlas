import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AuthProvider, useSession, METHOD_KEY, LEGACY_KEYS } from './session.store';
import { SILENT_AT_KEY, SILENT_OFF_KEY, checkSilently } from './silentSso';

vi.mock('./silentSso', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./silentSso')>()),
  checkSilently: vi.fn(),
}));

vi.mock('../api/session.api', () => ({
  loginRequest: vi.fn(),
  logoutRequest: vi.fn(),
  fetchMe: vi.fn(),
  fetchAuthConfig: vi.fn(),
}));
import { loginRequest, logoutRequest, fetchMe, fetchAuthConfig } from '../api/session.api';
import { notifyUnauthorized } from '../../../shared/api/apiClient';

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
const ADMIN = { id: '1', email: 'a@webatlas.test', full_name: 'A', role: 'admin' as const };
const mocked = (f: unknown) => f as ReturnType<typeof vi.fn>;

/** Nothing the browser keeps may look like a token: the session lives in an HttpOnly cookie. */
function expectNoTokenStored() {
  for (const key of LEGACY_KEYS) expect(localStorage.getItem(key)).toBeNull();
  const stored = [...Object.keys(localStorage), ...Object.values(localStorage)].join(' ');
  expect(stored).not.toMatch(/tok|idt/i);
}

describe('session store', () => {
  // Silent sign-in has its own tests below; here it stays off so the API calls counted are these.
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem(SILENT_OFF_KEY, '1');
    mocked(logoutRequest).mockResolvedValue({ endSessionUrl: null });
  });

  it('starts anonymous without a sign-in hint, and asks the API nothing', async () => {
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('anonymous'));
    expect(result.current.currentUser).toBeNull();
    expect(fetchMe).not.toHaveBeenCalled();
  });

  it('login keeps the user and a sign-in hint, never a token', async () => {
    mocked(loginRequest).mockResolvedValue({ user: ADMIN });
    const { result } = renderHook(() => useSession(), { wrapper });
    await act(async () => { await result.current.login({ email: ADMIN.email, password: 'pw' }); });
    expect(result.current.status).toBe('authenticated');
    expect(result.current.currentUser).toEqual(ADMIN);
    expect(localStorage.getItem(METHOD_KEY)).toBe('local');
    expectNoTokenStored();
  });

  it('logout forgets the user and asks the API to clear the session cookie', async () => {
    mocked(loginRequest).mockResolvedValue({ user: ADMIN });
    const { result } = renderHook(() => useSession(), { wrapper });
    await act(async () => { await result.current.login({ email: ADMIN.email, password: 'pw' }); });
    act(() => { result.current.logout(); });
    expect(result.current.status).toBe('anonymous');
    expect(result.current.currentUser).toBeNull();
    expect(localStorage.getItem(METHOD_KEY)).toBeNull();
    expect(logoutRequest).toHaveBeenCalledTimes(1);
    expect(logoutRequest).toHaveBeenCalledWith(false);
  });

  it('rehydrates the cookie session via fetchMe when the hint says it was signed in', async () => {
    localStorage.setItem(METHOD_KEY, 'sso');
    mocked(fetchMe).mockResolvedValue(ADMIN);
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(result.current.currentUser).toEqual(ADMIN);
  });

  it('removes tokens an older version left in localStorage', async () => {
    localStorage.setItem('webatlas.token', 'old-tok');
    localStorage.setItem('webatlas.idToken', 'old-idt');
    renderHook(() => useSession(), { wrapper });
    await waitFor(() => expectNoTokenStored());
  });

  it('completeSso loads the user and remembers the method', async () => {
    mocked(fetchMe).mockResolvedValue(ADMIN);
    const { result } = renderHook(() => useSession(), { wrapper });
    await act(async () => { await result.current.completeSso(); });
    expect(result.current.status).toBe('authenticated');
    expect(result.current.method).toBe('sso');
    expect(localStorage.getItem(METHOD_KEY)).toBe('sso');
    expectNoTokenStored();
  });

  it('signing out of an SSO session goes where the API says the Keycloak session ends', async () => {
    mocked(fetchMe).mockResolvedValue(ADMIN);
    mocked(logoutRequest).mockResolvedValue({ endSessionUrl: 'http://kc/logout?client_id=webatlas-api&id_token_hint=idt' });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      const { result } = renderHook(() => useSession(), { wrapper });
      await act(async () => { await result.current.completeSso(); });
      act(() => { result.current.logout(); });
      expect(result.current.status).toBe('anonymous');
      await waitFor(() => expect(assign).toHaveBeenCalledWith('http://kc/logout?client_id=webatlas-api&id_token_hint=idt'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('?dang-xuat=1 (GeoNode signed out) signs out everywhere instead of rehydrating', async () => {
    localStorage.setItem(METHOD_KEY, 'sso');
    mocked(fetchMe).mockResolvedValue(ADMIN);
    mocked(logoutRequest).mockResolvedValue({ endSessionUrl: 'http://kc/logout?client_id=webatlas-api' });
    window.history.pushState(null, '', '/ban-do?dang-xuat=1&x=2');
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      const { result } = renderHook(() => useSession(), { wrapper });
      await waitFor(() => expect(assign).toHaveBeenCalledWith('http://kc/logout?client_id=webatlas-api'));
      expect(logoutRequest).toHaveBeenCalledWith(true);
      expect(fetchMe).not.toHaveBeenCalled();
      expect(result.current.status).toBe('anonymous');
      expect(sessionStorage.getItem(SILENT_OFF_KEY)).toBe('1');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(`${window.location.pathname}${window.location.search}`).toBe('/ban-do?x=2');
    window.history.pushState(null, '', '/');
  });

  it('a 401 forgets an SSO session without leaving for Keycloak', async () => {
    mocked(fetchMe).mockResolvedValue(ADMIN);
    const { result } = renderHook(() => useSession(), { wrapper });
    await act(async () => { await result.current.completeSso(); });
    // A silent check ran a moment ago: the 401 itself must not ask for the SSO configuration.
    sessionStorage.setItem(SILENT_AT_KEY, String(Date.now()));
    act(() => { notifyUnauthorized(); });
    expect(result.current.status).toBe('anonymous');
    expect(fetchAuthConfig).not.toHaveBeenCalled();
    expect(logoutRequest).not.toHaveBeenCalled();
  });

  it('a local sign-out stays in the app (no provider session to end)', async () => {
    mocked(loginRequest).mockResolvedValue({ user: ADMIN });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      const { result } = renderHook(() => useSession(), { wrapper });
      await act(async () => { await result.current.login({ email: ADMIN.email, password: 'pw' }); });
      expect(result.current.method).toBe('local');
      await act(async () => { result.current.logout(); await Promise.resolve(); });
      expect(fetchAuthConfig).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('clears the session when rehydration fails (expired cookie)', async () => {
    localStorage.setItem(METHOD_KEY, 'local');
    mocked(fetchMe).mockRejectedValue(new Error('401'));
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('anonymous'));
    expect(localStorage.getItem(METHOD_KEY)).toBeNull();
  });
});

describe('silent sign-in', () => {
  const SSO = { sso: { loginPath: '/api/auth/oidc/login', endSessionUrl: 'https://kc.example/logout' }, password: false };
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
    mocked(logoutRequest).mockResolvedValue({ endSessionUrl: null });
  });

  it('signs in without a click when Keycloak already has a session', async () => {
    mocked(fetchAuthConfig).mockResolvedValue(SSO);
    mocked(checkSilently).mockResolvedValue(new URLSearchParams('ok=1&returnTo=/'));
    mocked(fetchMe).mockResolvedValue(ADMIN);
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(checkSilently).toHaveBeenCalledWith('/api/auth/oidc/login');
    expect(result.current.method).toBe('sso');
    expectNoTokenStored();
  });

  it('stays signed out, quietly, when Keycloak has none', async () => {
    mocked(fetchAuthConfig).mockResolvedValue(SSO);
    mocked(checkSilently).mockResolvedValue(null);
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(checkSilently).toHaveBeenCalled());
    expect(result.current.status).toBe('anonymous');
    expect(fetchMe).not.toHaveBeenCalled();
    expect(Number(sessionStorage.getItem(SILENT_AT_KEY))).toBeGreaterThan(0);
  });

  it('asks at most once every few minutes per tab', async () => {
    sessionStorage.setItem(SILENT_AT_KEY, String(Date.now()));
    renderHook(() => useSession(), { wrapper });
    await Promise.resolve();
    expect(fetchAuthConfig).not.toHaveBeenCalled();
  });

  it('never asks without single sign-on configured', async () => {
    mocked(fetchAuthConfig).mockResolvedValue({ sso: null, password: true });
    renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(fetchAuthConfig).toHaveBeenCalled());
    expect(checkSilently).not.toHaveBeenCalled();
  });

  it('a 401 renews the session silently while the Keycloak session lasts', async () => {
    sessionStorage.setItem(SILENT_AT_KEY, String(Date.now()));
    mocked(fetchMe).mockResolvedValue(ADMIN);
    mocked(fetchAuthConfig).mockResolvedValue(SSO);
    mocked(checkSilently).mockResolvedValue(new URLSearchParams('ok=1'));
    const { result } = renderHook(() => useSession(), { wrapper });
    await act(async () => { await result.current.completeSso(); });
    sessionStorage.removeItem(SILENT_AT_KEY);
    act(() => { notifyUnauthorized(); });
    await waitFor(() => expect(checkSilently).toHaveBeenCalled());
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(fetchMe).toHaveBeenCalledTimes(2);
  });

  it('signing out turns it off for the tab, until the next sign-in', async () => {
    sessionStorage.setItem(SILENT_AT_KEY, String(Date.now()));
    mocked(loginRequest).mockResolvedValue({ user: ADMIN });
    const { result } = renderHook(() => useSession(), { wrapper });
    act(() => result.current.logout());
    expect(sessionStorage.getItem(SILENT_OFF_KEY)).toBe('1');
    await act(async () => { await result.current.login({ email: 'a@webatlas.test', password: 'x' }); });
    expect(sessionStorage.getItem(SILENT_OFF_KEY)).toBeNull();
  });
});
