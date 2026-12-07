import { apiRequest } from '../../../shared/api/apiClient';
import { API_BASE_URL } from '../../../shared/config';
import type { AuthConfig, CurrentUser, LoginCredentials } from '../model/session.types';

/** Signs in with a WebATLAS password; the API sets the session cookie and answers with the user. */
export function loginRequest(c: LoginCredentials): Promise<{ user: CurrentUser }> {
  return apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify(c) });
}

/**
 * Ends the session: the API clears its cookies and says where to end the Keycloak session too
 * (null after a password sign-in, or when the provider is unreachable). `everywhere`: end the Keycloak
 * session even when this app holds no SSO session (signing out started in GeoNode).
 */
export function logoutRequest(everywhere = false): Promise<{ endSessionUrl: string | null }> {
  return apiRequest(everywhere ? '/api/auth/logout?everywhere=1' : '/api/auth/logout', { method: 'POST' });
}

export async function fetchMe(): Promise<CurrentUser> {
  const { user } = await apiRequest<{ user: CurrentUser }>('/api/auth/me');
  return user;
}

export function fetchAuthConfig(): Promise<AuthConfig> {
  return apiRequest<AuthConfig>('/api/auth/config');
}

/** Leaves the app for the API's SSO start, which redirects to Keycloak and back to /dang-nhap/xong. */
export function startSsoLogin(loginPath: string, returnTo: string): void {
  const url = new URL(`${API_BASE_URL}${loginPath}`, window.location.origin);
  url.searchParams.set('returnTo', returnTo);
  window.location.assign(url.toString());
}
