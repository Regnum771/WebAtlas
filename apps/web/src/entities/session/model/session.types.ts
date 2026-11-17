import type { Grant } from '@webatlas/shared';

export type Role = 'admin' | 'viewer';

export interface CurrentUser {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  isAdmin: boolean;
  grants: Grant[];
}

export type SignInMethod = 'local' | 'sso';

/**
 * GET /api/auth/config. `sso` is null when the API has no single sign-on configured; `password` is
 * false when the API turns the password sign-in off (the public site). An API without the field
 * offers the password sign-in.
 */
export interface AuthConfig {
  sso: { loginPath: string; endSessionUrl: string } | null;
  password?: boolean;
}

export interface LoginCredentials {
  email: string;
  password: string;
}
