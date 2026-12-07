import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { onUnauthorized } from '../../../shared/api/apiClient';
import { loginRequest, logoutRequest, fetchMe, fetchAuthConfig } from '../api/session.api';
import type { CurrentUser, LoginCredentials, SignInMethod } from './session.types';
import { checkSilently, shouldCheckSilently, SILENT_AT_KEY, SILENT_OFF_KEY } from './silentSso';

/**
 * How this browser last signed in (a WebAtlas password, or the platform's single sign-on), present
 * only while signed in. It is a hint, not a credential: the session itself is an HttpOnly cookie the
 * API set, which no script can read. With the hint, a reload asks the API who is signed in; without
 * it, an anonymous visitor makes no request that is bound to fail.
 */
export const METHOD_KEY = 'webatlas.signInMethod';
/** Where tokens used to be kept, before the session moved into a cookie; removed on sight. */
export const LEGACY_KEYS = ['webatlas.token', 'webatlas.idToken'] as const;
/**
 * ?dang-xuat=1 on any page signs out of everything: GeoNode's own sign-out lands here
 * (ACCOUNT_LOGOUT_REDIRECT_URL in webatlas_geonode_settings.py), so the WebATLAS and Keycloak sessions
 * end with it.
 */
export const SIGN_OUT_PARAM = 'dang-xuat';

const askedToSignOut = () => new URLSearchParams(window.location.search).get(SIGN_OUT_PARAM) === '1';

type Status = 'anonymous' | 'authenticating' | 'authenticated';

interface SessionContextValue {
  status: Status;
  currentUser: CurrentUser | null;
  method: SignInMethod;
  login: (c: LoginCredentials) => Promise<void>;
  /** After the SSO callback set the session cookie: loads the user. */
  completeSso: () => Promise<void>;
  /** The user signing out; with SSO this also ends the Keycloak session (a full-page redirect). */
  logout: () => void;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

const storedMethod = (): SignInMethod => (localStorage.getItem(METHOD_KEY) === 'sso' ? 'sso' : 'local');

export function AuthProvider({ children }: { children: ReactNode }) {
  const [signingOut] = useState(askedToSignOut);
  const [status, setStatus] = useState<Status>(() =>
    localStorage.getItem(METHOD_KEY) && !signingOut ? 'authenticating' : 'anonymous'
  );
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [method, setMethod] = useState<SignInMethod>(storedMethod);

  // Forgets the session locally. Used on a 401 too, where redirecting to Keycloak would be wrong.
  const clear = useCallback(() => {
    localStorage.removeItem(METHOD_KEY);
    setCurrentUser(null);
    setMethod('local');
    setStatus('anonymous');
  }, []);

  const signOut = useCallback((everywhere: boolean) => {
    // Signing out means it: no silent sign-in in this tab until the user signs in again.
    sessionStorage.setItem(SILENT_OFF_KEY, '1');
    clear();
    // The API clears the session cookie; after an SSO sign-in it also says where Keycloak's ends.
    void logoutRequest(everywhere)
      .then(({ endSessionUrl }) => { if (endSessionUrl) window.location.assign(endSessionUrl); })
      .catch(() => { /* signed out here; the cookie and Keycloak's session end on their own timeout */ });
  }, [clear]);
  const logout = useCallback(() => signOut(false), [signOut]);

  // Sent here by GeoNode's sign-out: drop the parameter and sign out of everything.
  useEffect(() => {
    if (!signingOut) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(SIGN_OUT_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    signOut(true);
  }, [signingOut, signOut]);

  // apiClient calls this on any 401 (expired/invalid token mid-session).
  useEffect(() => { onUnauthorized(clear); }, [clear]);

  const login = useCallback(async (c: LoginCredentials) => {
    setStatus('authenticating');
    try {
      const { user } = await loginRequest(c);
      localStorage.setItem(METHOD_KEY, 'local');
      setCurrentUser(user);
      setMethod('local');
      setStatus('authenticated');
      sessionStorage.removeItem(SILENT_OFF_KEY);
    } catch (e) {
      clear();
      throw e;
    }
  }, [clear]);

  const completeSso = useCallback(async () => {
    setStatus('authenticating');
    try {
      const user = await fetchMe();
      localStorage.setItem(METHOD_KEY, 'sso');
      setCurrentUser(user);
      setMethod('sso');
      setStatus('authenticated');
      sessionStorage.removeItem(SILENT_OFF_KEY);
    } catch (e) {
      clear();
      throw e;
    }
  }, [clear]);

  // Rehydrate once on mount: with the hint, ask the API who the session cookie belongs to.
  useEffect(() => {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
    if (signingOut || !localStorage.getItem(METHOD_KEY)) return;
    setStatus('authenticating');
    fetchMe()
      .then((user) => { setCurrentUser(user); setStatus('authenticated'); })
      .catch(() => { clear(); });
  }, [clear, signingOut]);

  // Sign in once (silentSso.ts): signed out, at most every few minutes per tab, ask Keycloak in a hidden
  // frame whether the user already has a session (GeoNode, Dagster, another tab); if so, sign in
  // without a click. Also after a 401, so an expired token renews itself while Keycloak's session lasts.
  useEffect(() => {
    if (status !== 'anonymous') return;
    if (window.self !== window.top) return;
    // The visible sign-in return is under way there.
    if (window.location.pathname === '/dang-nhap/xong') return;
    if (!shouldCheckSilently()) return;
    sessionStorage.setItem(SILENT_AT_KEY, String(Date.now()));
    let live = true;
    void fetchAuthConfig()
      .then(({ sso }) => (sso ? checkSilently(sso.loginPath) : null))
      .then((found) => {
        if (live && found) return completeSso();
      })
      .catch(() => { /* stays signed out; the sign-in button still works */ });
    return () => { live = false; };
  }, [status, completeSso]);

  return (
    <SessionContext.Provider value={{ status, currentUser, method, login, completeSso, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within an AuthProvider');
  return ctx;
}
