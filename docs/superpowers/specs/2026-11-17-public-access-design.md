# Public access: edge entry, hostnames and single sign-on

Status: approved 2026-11-17; build steps 1–4 and 6 done, merged into `main` on 2026-11-30 (the edge
serves the web app, the public API and GeoServer's map services on 192.168.88.15:4000; nothing is
public until the edge proxy is switched on). WebATLAS goes live first; GeoNode (steps 5 and 7)
follows on its own hostname.
Builds on `2026-11-09-platform-shell-sso-design.md`, whose local addresses stay as they are for
development.

WebATLAS and GeoNode become reachable from the internet through the organisation's edge reverse
proxy, under `datasphere.id.vn`, with one sign-in shared by every production app. This document
records what is exposed, how requests are routed, how sign-in works, and why each choice was made
over its alternatives.

## Relation to the environments draft

`2026-11-13-deploy-environments-design.md` (branch `feat/deploy-environments`, a draft awaiting
approval) plans test and demo environments, images from CI and runtime web configuration. This
design is narrower and was approved later; where they overlap it replaces the draft's:

- **D9 and D10 (public addresses):** no quick tunnels; the organisation's edge proxy and the two
  hostnames here, instead of `demo.`, `test.`, `auth.` and `catalogue.` on a named tunnel.
- **D3 (one origin per environment):** kept, and extended: GeoNode gets its own hostname, Keycloak
  shares the WebATLAS one under `/auth/`.

The rest of the draft (environments, CI images, `config.json` at runtime, deploy script, Tailscale)
is compatible with this design and still open. The public site here would become the draft's demo
environment. The draft's guest account (D13) is a Keycloak user, so it still works with password
sign-in off on the public API.

## Goals and non-goals

Goals:

- Public, stable addresses for WebATLAS and for the GeoNode catalogue.
- One sign-in shared by WebATLAS, GeoNode and Dagster: a password is entered once.
- One port on this server reachable from other machines; every service behind it stays on 127.0.0.1.
- Operational tools (Dagster, the Keycloak and GeoServer admin consoles) stay off the internet.
- No visible data that the current permission model hides.

Non-goals (later work, listed under "Later"):

- Replacing the browser-stored token with a server-side session.
- Reshaping the API (`/v1`, one dataset model, one jobs resource).
- A development stack separate from production.

## Decisions

| # | Decision |
|---|---|
| D1 | Two public hostnames: `webatlas.datasphere.id.vn` (WebATLAS and Keycloak) and `webatlas-catalogue.datasphere.id.vn` (GeoNode). Both are one level under `datasphere.id.vn`, so Cloudflare's free certificate (`*.datasphere.id.vn`) covers them; the first plan, `catalogue.webatlas.datasphere.id.vn`, was two levels deep and was replaced on 2026-11-30. |
| D2 | The edge proxy terminates TLS and forwards both to one upstream, `http://192.168.88.15:4000`: WebATLAS at `/`, GeoNode at `/catalogue/`. |
| D3 | An nginx service, `edge`, owns port 4000 and is the only WebATLAS listener other machines can reach. It binds 0.0.0.0, as the organisation's admin asked; the server has no public interface (only the LAN, loopback and Docker's bridges). |
| D4 | Keycloak is served on the WebATLAS hostname under `/auth/` (`KC_HTTP_RELATIVE_PATH=/auth`). The realm stays `webatlas`. |
| D5 | Production apps (public WebATLAS, GeoNode, Dagster) use one issuer: `https://webatlas.datasphere.id.vn/auth/realms/webatlas`. Development (API 13001) keeps its local issuer. |
| D6 | Browsers use the public Keycloak address; servers use the internal one (`keycloak:8080`). |
| D7 | GeoNode is public behind a sign-in gate (oauth2-proxy), and its own sign-in redirects to Keycloak automatically. |
| D8 | Dagster stays internal (SSH tunnel), but signs in through the public issuer. |
| D9 | A dedicated public API instance (127.0.0.1:13010), with password sign-in turned off. |
| D10 | GeoServer is reached publicly only for map services, read-only, on the WebATLAS hostname. WPS is turned off; WCS stays on for the API's own server-side use and is refused publicly. |

## Architecture

```text
browser ─HTTPS─▶ organisation edge proxy (TLS, two hostnames)
                    │  webatlas.datasphere.id.vn/x            → http://192.168.88.15:4000/x
                    │  webatlas-catalogue.datasphere.id.vn/x  → http://192.168.88.15:4000/catalogue/x
                    ▼
               nginx "edge" 192.168.88.15:4000  (docker-compose.server.yml, host network)
                    ├── /catalogue/…  → oauth2-proxy 127.0.0.1:3071 → GeoNode 127.0.0.1:18000
                    ├── /api/…        → WebATLAS API (public) 127.0.0.1:13010
                    ├── /geoserver/…  → GeoServer 127.0.0.1:18081 (map services only)
                    ├── /auth/…       → Keycloak 127.0.0.1:8180 (realm webatlas only)
                    └── /…            → WebATLAS web build (static files)

SSH tunnel only: Dagster localhost:3070 · Keycloak admin · GeoServer admin · API 13001 (development)
```

## The edge proxy contract

| Public hostname | Upstream | Health check |
|---|---|---|
| `webatlas.datasphere.id.vn` | `http://192.168.88.15:4000/` | `GET /healthz` → 200 `ok` |
| `webatlas-catalogue.datasphere.id.vn` | `http://192.168.88.15:4000/catalogue/` | `GET /catalogue/healthz` → 200 `ok` |

- The `/catalogue` prefix is added by the edge and removed by our nginx. Visitors never see it: GeoNode
  is at the root of its hostname.
- On `webatlas.datasphere.id.vn`, `/catalogue/…` returns 404 at the edge and is never forwarded. This
  rule protects the origin split (see "Same-origin isolation"); when the edge also passes the original
  `Host`, our nginx enforces it a second time.
- The edge sets `X-Forwarded-Proto: https` and `X-Forwarded-For`. Passing the original `Host` is
  welcome, not required: our nginx sets the public `Host` itself before proxying.
- Request bodies up to 2 GiB (catalogue uploads); read timeout of at least 300 s.
- Port 4000 is restricted to the edge proxy's source address once the admin gives it.

## Routing on port 4000

```text
/healthz                                  → 200 ok, from nginx itself

/catalogue/…                              GeoNode (prefix stripped;
│                                           Host: webatlas-catalogue.datasphere.id.vn, X-Forwarded-Proto: https)
├── /catalogue/healthz                    → 200 ok
├── /catalogue/webatlas-bridge/           → 403 (internal API; the worker reaches django:8000 directly)
├── /catalogue/proxy/, /catalogue/gs/     → open until tested as a non-admin user, then blocked if unused
└── /catalogue/<anything else>            → oauth2-proxy 127.0.0.1:3071 → GeoNode 127.0.0.1:18000

everything else                           WebATLAS (Host: webatlas.datasphere.id.vn, X-Forwarded-Proto: https)
├── /                                     → web build, SPA fallback to index.html
├── /api/                                 → 127.0.0.1:13010
├── /geoserver/{wms,wfs,ows,gwc/service}
│   /geoserver/<workspace>/{wms,wfs,ows}  → 127.0.0.1:18081; GET, HEAD, OPTIONS; SERVICE=WPS refused in any case
├── /geoserver/<anything else>            → 403 (web/, rest/, wps, writes)
├── /auth/realms/webatlas/, /auth/resources/  → 127.0.0.1:8180
└── /auth/<anything else>                 → 403 (admin console, master realm)
```

## Sign-in

- **One issuer per environment.** Keycloak's session cookie belongs to the address the browser signed
  in at, so production apps must all send the browser to the same address. Public WebATLAS, GeoNode
  and Dagster all use `https://webatlas.datasphere.id.vn/auth/realms/webatlas`. Signing in to one
  signs the browser in to the others without a password; GeoNode's gate and its own sign-in redirect
  automatically, WebATLAS takes one click on its SSO button.
- **Dagster** is opened through the SSH tunnel at `localhost:3070`, but its oauth2-proxy sends the
  browser to the public issuer, and Keycloak's `dagster` client keeps its `localhost:3070` callback.
- **Development stays separate.** API 13001 and `localhost:5173` keep `http://localhost:8180/auth/realms/webatlas`.
  A development sign-in does not create a production session, and development keeps working when the
  edge is down.
- **Front channel public, back channel internal.** Code redemption, keys and user info go to
  `keycloak:8080` (containers) or `localhost:8180` (host processes), never back out through the edge.
- **The Keycloak admin console** uses the `master` realm and its own admin account, on the SSH tunnel.
- **Sign-out** ends the WebATLAS token and the Keycloak session. GeoNode and Dagster keep their own
  cookies until they expire (back-channel logout is later work, as in the 2026-11-09 design).

## Security model

What was checked on the running stack (2026-11-17):

- **WebATLAS access groups grant writes only** (`feature.create|update|delete`, `map.import`,
  `submission.review`, `users.manage`, `dictionary.manage`). There is no read permission to bypass:
  system layers are public by design.
- **GeoServer enforces GeoNode's permissions itself.** Anonymous WMS capabilities list 45 layers, the
  admin account 82. For a hidden layer, anonymous WMS GetMap returns `LayerNotDefined`, WFS GetFeature
  an exception, and GeoWebCache WMTS, TMS and WMS tiles 400 or 404. WebATLAS serves unpublished
  catalogue items only through its own proxy (`/api/catalogue/:id/wms`), which checks visibility.
- **GeoServer 2.28.5** is past the fixes for CVE-2024-36401 (2.23.6, 2.24.4, 2.25.2).
- **WPS and WCS answer anonymous requests** today. D10 turns WPS off in GeoServer; nginx refusing it is
  a second layer, not the fix, since path and query filters have gaps (letter case, workspace paths,
  POST bodies). WCS cannot be turned off: the API's catalogue copy fetches coverages with it
  (`catalogue/copy.ts`, server-side, straight to 127.0.0.1:18081). nginx refuses it to browsers, and
  the browser only ever uses `/ows` (WFS), `/<workspace>/wms` and `/gwc/service/wmts`.
- **The bridge** (`/webatlas-bridge/`) requires a bearer token; it is also kept off the public routes.
- **GeoNode's `/proxy/`** has an allow-list that includes internal hosts (`localhost`, `django`,
  `geonode`).

### Same-origin isolation (why GeoNode has its own hostname)

The WebATLAS token is kept in `localStorage` and lasts 12 hours. GeoNode serves user uploads
(`/uploaded/`) and rich-HTML content (geostories, documents). On a shared origin, one script in that
content, an uploaded SVG for example, could read the token and call the API as the signed-in user.
A separate hostname is a separate origin, and `localStorage` is per origin.

Origins are isolated; sites are not. `id.vn` is a public suffix, so everything under
`datasphere.id.vn` is one site, and a script on one host could set a cookie for the parent domain
(cookie tossing). It does not matter while WebATLAS uses no session cookie; when it does (Later),
the cookie gets the `__Host-` prefix and a CSRF check.

Keycloak shares the WebATLAS origin because its pages are trusted code, not user content. The
remaining risk is an XSS in WebATLAS itself reaching Keycloak's account page; it can be split onto
its own hostname later without changing anything else.

## Justifications and alternatives

| Alternative | Why not |
|---|---|
| One hostname, GeoNode under `/catalogue/` | GeoNode cannot run under a path: Django, MapStore, its nginx and GeoServer links build root-absolute URLs (`/static/`, `/api/v2/`, `/account/`, `/geoserver/`), and `/api/` and `/static/` would also clash with WebATLAS. Response rewriting breaks previews, uploads and sign-in quietly. It would also put GeoNode's uploads on the WebATLAS origin. |
| GeoNode at the root, WebATLAS under `/atlas/` | Removes the subpath problem but keeps every app on one origin (the XSS exposure above), and needs a router base path, a prefixed API and prefix-aware URLs in WebATLAS. |
| Rebuilding WebATLAS inside GeoNode | Discards the React app and Node API and merges two permission models; months of work, tied to GeoNode's upgrade cycle. |
| A third hostname for Keycloak (`auth.`) | Extra DNS name and certificate for no gain while Keycloak serves only trusted pages; available later if needed. |
| Keycloak at `/realms/webatlas/` without a prefix | Works, but the path does not say what it is, and Keycloak's `/resources/` collides with GeoNode's own `/resources/` if the two ever share a host. `/auth/` groups everything Keycloak serves under one name. |
| Renaming the realm | Changes the issuer every client checks, and visitors gain nothing; the realm name is the shared user directory's name. |
| One upstream port per hostname (4000, 4001, …) | More firewall rules, health checks and proxy entries to keep in sync. One port routed by path lets the edge stay simple and lets us add or move services without touching the edge. Kept as an option if the admin prefers it. |
| Routing by `Host` only (no `/catalogue` prefix) | Equally valid; it needs the edge to preserve `Host`. The prefix works whatever the edge does with `Host`, which suits a path-based edge configuration. |
| Cloudflare quick tunnels | Hostnames change on every restart (redirect URIs, origins and GeoNode's address with them), each tunnel caps in-flight requests (map panning bursts tile requests), and there is no uptime guarantee. The organisation controls the domain and already runs an edge proxy. |
| Dagster on a public hostname behind sign-in | It launches pipeline runs and `server_info` shows its version; it is an operations tool, treated like the Keycloak admin console. |
| One issuer everywhere, development included | Single sign-on into development is not worth making development depend on the public edge, or a development sign-in creating a production session. |
| GeoNode public without the gate | Simpler, and GeoNode's own permissions already hide unpublished data. The gate was requested; it costs one oauth2-proxy and no extra password prompt (it reuses the Keycloak session). |
| Password sign-in on the public API | Sidesteps Keycloak's lockout and MFA and puts a second account system on the internet. It stays on the development API for tests and as break-glass access. |
| GeoServer served only through the WebATLAS API | Strongest isolation, but rewrites how the map loads every layer. GeoServer's own permissions already hold (checked above); read-only map services plus WPS off is the proportionate step. |
| nginx in its own Docker network | It must reach the host-run API and services bound to 127.0.0.1; the host network does that without publishing more ports. |

## Settings that change

| Where | Setting | Value |
|---|---|---|
| Keycloak | `KC_HTTP_RELATIVE_PATH` | `/auth` |
| | `KC_PROXY_HEADERS` | `xforwarded` |
| Client `webatlas-api` | redirect URI, web origin, post-logout | `https://webatlas.datasphere.id.vn/api/auth/oidc/callback`, `https://webatlas.datasphere.id.vn`, `https://webatlas.datasphere.id.vn/*` (localhost entries kept) |
| Client `geonode` | redirect URI, web origin, post-logout | `https://webatlas-catalogue.datasphere.id.vn/account/geonode_openid_connect/login/callback/`, `https://webatlas-catalogue.datasphere.id.vn`, `https://webatlas-catalogue.datasphere.id.vn/*` |
| Client `geonode-gate` (new) | redirect URI | `https://webatlas-catalogue.datasphere.id.vn/oauth2/callback` |
| Public API (13010) | `WEB_ORIGIN`, `CORS_ORIGIN` | `https://webatlas.datasphere.id.vn` |
| | `OIDC_ISSUER_URL` | `https://webatlas.datasphere.id.vn/auth/realms/webatlas` |
| | `OIDC_REDIRECT_URI` | `https://webatlas.datasphere.id.vn/api/auth/oidc/callback` |
| | `PLATFORM_KEYCLOAK_URL`, `PLATFORM_GEONODE_URL` | `https://webatlas.datasphere.id.vn/auth`, `https://webatlas-catalogue.datasphere.id.vn` |
| | `PASSWORD_LOGIN` | `off` (new setting) |
| | `OIDC_BACKCHANNEL_URL` | `http://127.0.0.1:8180/auth/realms/webatlas` (new setting: discovery, token and keys internally, with the public issuer in `X-Forwarded-*`) |
| | `TRUST_PROXY` | `loopback` (new setting: client address from nginx's `X-Forwarded-For`, so the per-address rate limit of 100 requests a minute is per visitor, not shared by all) |
| | `PLATFORM_GEONODE_INTERNAL_URL`, `PLATFORM_KEYCLOAK_INTERNAL_URL` | `http://127.0.0.1:18000`, `http://127.0.0.1:8180/auth` (new settings: the hub's health probes stay inside) |
| | `JWT_SECRET`, `JWT_EXPIRES_IN` | its own key; `1h` |
| Development API (13001) | `OIDC_ISSUER_URL` | `http://localhost:8180/auth/realms/webatlas` |
| Web build (public) | `VITE_API_BASE_URL`, `VITE_GEOSERVER_URL` | `https://webatlas.datasphere.id.vn`, `https://webatlas.datasphere.id.vn/geoserver` |
| GeoNode | `SITEURL` | `https://webatlas-catalogue.datasphere.id.vn/` |
| | `ALLOWED_HOSTS` | adds `webatlas-catalogue.datasphere.id.vn` |
| | `GEOSERVER_PUBLIC_LOCATION`, `GEOSERVER_WEB_UI_LOCATION` | `https://webatlas-catalogue.datasphere.id.vn/geoserver/` |
| | `KEYCLOAK_PUBLIC_REALM_URL`, `KEYCLOAK_INTERNAL_REALM_URL` | `https://webatlas.datasphere.id.vn/auth/realms/webatlas`, `http://keycloak:8080/auth/realms/webatlas` |
| | `WEBATLAS_WEB_URL` | `https://webatlas.datasphere.id.vn` |
| | sign-in | redirects to Keycloak without the provider button |
| GeoNode gate (oauth2-proxy, 127.0.0.1:3071) | issuer, login URL | public issuer; redeem, keys and user info through `keycloak:8080/auth/…`; skip-auth for the hub's health probe (`GET ^/api/v2/$`) |
| Dagster oauth2-proxy | `--oidc-issuer-url`, `--login-url` | the public issuer; back-channel URLs through `keycloak:8080/auth/…` |
| GeoServer | WPS | off (WCS stays on; see Security model) |

## Build order

Each step that changes the live stack is announced before it runs.

1. Done: nginx `edge` on 192.168.88.15:4000 with `/healthz` and `/catalogue/healthz`.
2. Done: public API instance on 13010 (`infra/public/webatlas-public-api.service`, a systemd user
   service; settings in `~/webatlas-data/public-api.env`), with `PASSWORD_LOGIN`, `OIDC_BACKCHANNEL_URL`,
   `TRUST_PROXY` and the internal health URLs.
3. Done: public web build (`infra/public/build-web.sh`, same-origin `/api` and `/geoserver`), served by
   `edge` with the API, GeoServer's map services and the refusals; checked in a browser once.
4. Done (2026-11-17): Keycloak under `/auth/` with `KC_PROXY_HEADERS=xforwarded`, as server-only
   overrides in `docker-compose.server.yml` (local development keeps the root). Client addresses through
   `infra/public/keycloak-clients.sh` (the public ones added, the retired LAN demo's `:5173` ones
   removed). GeoNode, Dagster's oauth2-proxy and the development API (13001) moved to
   `http://localhost:8180/auth/realms/webatlas`; GeoNode and Dagster switch to the public issuer when
   the edge goes live, with step 5, since a public sign-in address before then would lock them out.
   The hand-made LAN demo (`:5173`) and the quick-tunnel demo were retired the same day.
5. GeoNode's public address, automatic sign-in and the gate (live; recreates the GeoNode containers).
6. Done (2026-11-30): GeoServer's WPS off (`<enabled>false</enabled>` in the data directory's
   `wps.xml`, then `POST /rest/reload`; GeoServer has no REST endpoint for WPS settings). Every WPS
   address, workspace ones included, answers "Service WPS is disabled". WCS stays on. The public
   API's `PLATFORM_GEONODE_URL` is unset until step 5, so the hub shows the catalogue as not
   connected rather than linking to a hostname that does not exist yet. Made-up addresses are a 404
   on the edge; it falls back to the app only for the app's own pages.
7. Test `/proxy/` and `/gs/` as a non-admin user (add a remote service, preview a private layer, edit a style); block what is unused.
8. Restrict port 4000 to the edge proxy's address.
9. End-to-end check once the edge is switched on: both sites, one sign-in across WebATLAS, GeoNode and Dagster, the blocked paths, and a map export.

## Verification

- `curl` each route on 4000 with the edge's headers: expected upstream, status and `Host`.
- Every blocked path returns 403 or 404: GeoServer `web/`, `rest/`, WPS in any letter case and under
  a workspace, writes; Keycloak `/auth/admin/` and `/auth/realms/master/`; `/catalogue/webatlas-bridge/`;
  `/catalogue/` reached on the WebATLAS hostname.
- Anonymous: hidden GeoServer layers stay refused; GeoNode pages redirect to sign-in.
- Sign in once on WebATLAS, then open GeoNode and Dagster: no password prompt.
- The print page exports a PNG (same-origin map services keep the canvas exportable).
- Browser checks run once per change, not in loops: they load tiles from the live GeoServer.

## Risks and open items

- **The root disk is full.** Docker images and container layers live on `/`; pulling or rebuilding
  images is blocked until space is freed (needs the server admin). The services in this design reuse
  images already present. A recreated container cannot write to its own filesystem either: on
  2026-11-17 Keycloak crash-looped for about four minutes because it could not create its Vert.x cache
  in `/tmp` (fixed with `tmpfs: /tmp`). Any other service that writes inside its container needs the
  same, or a volume on `/home`, before it is recreated.
- **The 12-hour token in `localStorage`.** Isolation removes the GeoNode route to it, not an XSS in
  WebATLAS itself; a logout endpoint alone does not revoke it. Until the session work, the public
  API's `JWT_EXPIRES_IN` can drop to about one hour.
- **The edge's `/catalogue/` rule** on the WebATLAS hostname is load-bearing; it is part of the request
  to the admin and part of the verification.
- **Development is not separate from production.** API 13001 uses the production database and realm.
- **The public API runs at boot only with lingering.** It is a systemd user service; until
  `loginctl enable-linger ngoquockhanh` is run once, it starts at the first login after a reboot.
- **Client addresses from any private range are believed** (`set_real_ip_from`) until step 8 narrows
  it to the edge's address; until then a LAN host can choose its own rate-limit key.

## Later

- An HttpOnly session cookie (`__Host-` prefix, CSRF check) replacing the browser-stored token, which
  also gives revocation and a real logout.
- Back-channel logout for GeoNode and Dagster.
- A development realm or stack with its own data.
- Keycloak groups driving WebATLAS roles, so access is assigned in one place.
- API reshaping: `/v1`, one dataset model and id naming, one jobs resource, one versioning model.
