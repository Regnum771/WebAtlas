import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** The repository root, from this file's location (apps/api/src/config). */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** Where the workspace file store lives when WORKSPACE_FILES_DIR is not set. */
export const DEFAULT_WORKSPACE_FILES_DIR = path.join(REPO_ROOT, 'var', 'workspace-files');
/** Where the terrain build stage writes dem.tif, slope.tif and aspect.tif when TERRAIN_DIR is not set. */
export const DEFAULT_TERRAIN_DIR = path.join(REPO_ROOT, 'var', 'terrain');

const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 chars'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  API_PORT: z.coerce.number().default(3001),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // Optional: env.ts parses at import time and every API test builds the app,
  // so a required key would break the whole suite and every dev machine that
  // has not been given one. The route returns 503 when it is absent.
  ANTHROPIC_API_KEY: z.string().optional(),
  ASSISTANT_MODEL: z.string().default('claude-haiku-4-5'),
  /** Tokens per user per UTC day. 0 disables the ceiling. */
  ASSISTANT_DAILY_TOKEN_BUDGET: z.coerce.number().int().min(0).default(200000),
  ASSISTANT_SESSION_TTL_MS: z.coerce.number().int().min(60000).default(1800000),
  /** Connection string for the read-only webatlas_assistant role (Task 8). */
  ASSISTANT_DATABASE_URL: z.string().url().optional(),
  /** Where build_scenarios.py wrote the flood frames; defaults to the repo cache path. */
  FLOOD_FRAMES_DIR: z.string().optional(),
  /**
   * Root of the workspace file store (uploads, COGs, exports); see workspaceFilesDir(). Absolute
   * or empty (unset): a relative root would follow the working directory, and the cleanup that
   * removes files from the store must never be pointed somewhere else by where it was started.
   */
  WORKSPACE_FILES_DIR: z
    .string()
    .optional()
    .refine((v) => !v || path.isAbsolute(v), 'WORKSPACE_FILES_DIR must be an absolute path'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** The terrain COGs (atlas-data stage `terrain`). Absolute; read on every call like WORKSPACE_FILES_DIR. */
  TERRAIN_DIR: z.string().optional().refine((v) => !v || path.isAbsolute(v), 'TERRAIN_DIR must be an absolute path'),
  /** See passwordLoginEnabled(). Listed here so a mistyped value stops the API at start. */
  PASSWORD_LOGIN: z.enum(['on', 'off']).default('on'),
  /**
   * Which hops' X-Forwarded-For to believe, as Fastify's trustProxy: `loopback`, or a comma-separated
   * list of addresses and CIDRs. Unset: none, and the client address is the socket's. Behind the edge
   * nginx (which resolves the real client itself) `loopback`; otherwise every visitor would share
   * nginx's address, and with it the per-address rate limit.
   */
  TRUST_PROXY: z.string().optional().or(z.literal('').transform(() => undefined)),
});

const OptionalUrl = z.string().url().optional().or(z.literal('').transform(() => undefined));

/**
 * Single sign-on (Keycloak, OIDC code flow). Enabled only when all four are set, so tests, CI and a
 * machine without the platform stack keep the password sign-in alone. Read on every call, like
 * workspaceFilesDir(), so tests can switch it on.
 */
const OidcEnv = z.object({
  /** The issuer as browsers and tokens see it, e.g. http://localhost:8180/realms/webatlas. */
  OIDC_ISSUER_URL: OptionalUrl,
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  /** This API's callback, registered on the client: http://localhost:3001/api/auth/oidc/callback. */
  OIDC_REDIRECT_URI: OptionalUrl,
  /** The web app's origin: where the callback hands the token over and sign-out returns to. */
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  /**
   * Optional. Where this API reaches the issuer itself when OIDC_ISSUER_URL is a public address the
   * server should not loop out to, e.g. http://127.0.0.1:8180/auth/realms/webatlas. Discovery, the
   * token endpoint and the keys are fetched here, with the issuer's host and scheme in
   * X-Forwarded-Host/-Proto/-Port, so a provider that trusts those headers (Keycloak with
   * KC_PROXY_HEADERS=xforwarded) still answers as the public issuer. Browsers keep the public address.
   */
  OIDC_BACKCHANNEL_URL: OptionalUrl,
  /**
   * Optional. Where Keycloak sends the browser after signing out; default the web app's root. On the
   * server GeoNode shares the origin, so this passes through GeoNode's own sign-out on the way back:
   * https://webatlas.datasphere.id.vn/catalogue/account/logout/?next=/ (it must match the client's
   * post-logout redirect URIs).
   */
  OIDC_POST_LOGOUT_REDIRECT_URI: OptionalUrl,
});

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webOrigin: string;
  /** Where Keycloak's sign-out returns the browser (OIDC_POST_LOGOUT_REDIRECT_URI, else webOrigin + '/'). */
  postLogoutRedirectUri: string;
  /** The issuer's internal address for server-to-server calls (OIDC_BACKCHANNEL_URL); absent: the issuer itself. */
  backchannel?: string;
}

export function oidcConfig(env: NodeJS.ProcessEnv = process.env): OidcConfig | null {
  const e = OidcEnv.parse(env);
  if (!e.OIDC_ISSUER_URL || !e.OIDC_CLIENT_ID || !e.OIDC_CLIENT_SECRET || !e.OIDC_REDIRECT_URI) return null;
  const webOrigin = e.WEB_ORIGIN.replace(/\/+$/, '');
  return {
    issuer: e.OIDC_ISSUER_URL.replace(/\/+$/, ''),
    clientId: e.OIDC_CLIENT_ID,
    clientSecret: e.OIDC_CLIENT_SECRET,
    redirectUri: e.OIDC_REDIRECT_URI,
    webOrigin,
    postLogoutRedirectUri: e.OIDC_POST_LOGOUT_REDIRECT_URI || `${webOrigin}/`,
    ...(e.OIDC_BACKCHANNEL_URL ? { backchannel: e.OIDC_BACKCHANNEL_URL.replace(/\/+$/, '') } : {}),
  };
}

/**
 * Whether POST /api/auth/login, the local password sign-in, is offered (PASSWORD_LOGIN, default on).
 * Off on the public API, where Keycloak is the only way in (its lockout and MFA apply); on for
 * development, tests and break-glass access when Keycloak is down. Read on every call, like
 * oidcConfig(), so tests can switch it.
 */
export function passwordLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return EnvSchema.shape.PASSWORD_LOGIN.parse(env.PASSWORD_LOGIN || undefined) === 'on';
}

export type AppConfig = z.infer<typeof EnvSchema>;

export const config: AppConfig = EnvSchema.parse(process.env);

/**
 * The workspace file store root. Read from the environment on every call rather than from
 * `config`, which is parsed once at import: tests point the store at a temp directory after the
 * app's modules are loaded. An empty value counts as unset.
 */
export function workspaceFilesDir(): string {
  return EnvSchema.shape.WORKSPACE_FILES_DIR.parse(process.env.WORKSPACE_FILES_DIR) || DEFAULT_WORKSPACE_FILES_DIR;
}

/** The terrain COGs' folder, read on every call so tests can point it at fixtures. */
export function terrainDir(): string {
  return EnvSchema.shape.TERRAIN_DIR.parse(process.env.TERRAIN_DIR) || DEFAULT_TERRAIN_DIR;
}
