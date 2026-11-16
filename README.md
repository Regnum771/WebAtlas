# WebATLAS — Water Resources WebGIS

An interactive WebGIS for Vietnam water resources (rivers, dams/reservoirs, monitoring
stations, and hazard layers such as flood, drought, saltwater intrusion, and
flood-generation zones). Built with React 19 + OpenLayers, evolving from a static viewer
into a role-based platform with a spatial database, a backend API, and an editable admin map.

## Architecture

Four cooperating services (see the design spec for detail):

- **PostgreSQL + PostGIS** — single source of truth for thematic feature data (`app` + `water` schemas).
- **GeoServer** — publishes the water/hazard layers read-only as WFS (GeoJSON).
- **Node/TS API** (Fastify) — the only writer: admin auth (JWT), user management, validation, and feature CRUD → PostGIS.
- **React + OpenLayers frontend** — public viewer (no login) + administrator login/editing.

Roles: **public viewer** (read-only, no login), **viewer/editor** (authenticated, read-only),
and **administrator** (the only role that writes).
Authorization is enforced by the API (every admin route requires an admin JWT); the frontend
authenticates its calls and gates admin UI, but the backend is the real security boundary.

## Monorepo layout

```
webatlas/
  apps/
    web/            # React 19 + Vite + OpenLayers frontend (Feature-Sliced Design)
    api/            # Fastify + TypeScript API (auth, users, layer feature CRUD, migrations)
  packages/
    shared/         # @webatlas/shared — cross-cutting TS types (layer keys, geometry + attribute maps)
    versioning/     # @webatlas/versioning — dataset versions, activation, river hierarchy, feature loading (used by api and atlas-data)
    atlas-data/     # @webatlas/atlas-data — dataset registry + build pipeline (atlas:up / atlas:build / atlas:status / atlas:verify)
  infra/
    docker-compose.yml   # PostGIS + GeoServer, plus the atlas-tools image the pipeline runs its scripts in
    postgis/init.sql     # extensions (postgis, citext) + app/water schemas
    .env.example         # copy to .env (git-ignored) before running the stack
  docs/runbooks/    # data setup order + per-dataset runbooks (start at README.md)
  docs/superpowers/
    specs/          # design specs
    plans/          # phased implementation plans
```

Uses **npm workspaces**. Requires **Node 22** (`>=22 <23`; `atlas:up` rejects any other major) and **npm ≥ 10**.

## Getting started

**Prerequisites:** Node 22, npm 10, Docker (Desktop on Windows/macOS) with Compose v2, and git.
Nothing else: the Python geo stack, GDAL and `raster2pgsql` run inside the `atlas-tools` image.
Allow at least 6 GB free on the drive holding the repository.

```bash
npm install
npm run atlas:up
```

`atlas:up` checks the machine, creates `infra/.env` and `apps/api/.env` from their examples when
missing (local development defaults), starts PostGIS and GeoServer, builds the tools image, applies
migrations, builds every dataset and verifies the result. The first run downloads about 1.2 GB
(the OpenStreetMap Vietnam extract and FABDEM elevation tiles) and took **about 19 minutes** from a
fresh clone on the reference machine, on a line that downloaded at about 52 Mbit/s. That was measured in
one uninterrupted run (2026-10-04), with the tools image already cached by Docker;
a machine that has never built that image adds a few minutes. The basemap load alone takes about
5 minutes and needs about 1 GB of memory in Docker. Re-running resumes: finished work is skipped. To skip the elevation
data: `npm run atlas:up -- --except dem` (contours depend on it and are skipped too).

Then create an administrator (there is no default login) and start the app:

```bash
npm run create-admin -w @webatlas/api -- --email you@example.com --password "…" --name "…"
npm run dev -w @webatlas/api    # API at http://localhost:3001
npm run dev:web                 # web app at http://localhost:5173
```

Where things run (default ports; `POSTGRES_PORT` and `GEOSERVER_PORT` in `infra/.env` change the first two, and
`apps/api/.env` must then point at them): PostgreSQL + PostGIS at `localhost:5432`, GeoServer at
`http://localhost:8080/geoserver/` (WFS: `/geoserver/ows?service=WFS&request=GetCapabilities`), the API at
`http://localhost:3001` (`GET /health` returns `{"status":"ok"}`), the web app at `http://localhost:5173`. Use at least
8 characters for the administrator password: `create-admin` does not check it, but the API enforces that for the users
it creates.

### Day-to-day

| Command | Does |
|---|---|
| `npm run atlas:status` | What is built, stale, missing or failed — and the one command to run next |
| `npm run atlas:build -- --only <id>` | Build one dataset and its dependencies |
| `npm run atlas:build -- --force <id>` | Rebuild a dataset on purpose, from the same inputs. Forcing invalidates its dependents, which rebuild only if they are in the selection: `--force basemap` alone also rebuilds `reference_entities`, while `--only basemap --force basemap` leaves it `missing` until a full build |
| Newer OpenStreetMap extract | The basemap extract is pinned to a first-of-month Geofabrik file: bump its date and `sha256` in `packages/atlas-data/src/descriptors/basemap.ts`, then `npm run atlas:build` (see `docs/runbooks/self-hosted-basemap.md`) |
| `npm run atlas:verify` | Check the atlas actually serves: stages, probes, layers, lineage |
| `npm run atlas:build -- --supersede-edits <layer>` | Load new seed content over a layer that has steward edits on top. Without it the build stops rather than hide the edits; `--force` never implies it |
| `npm run atlas:adopt` | A machine set up before the registry, or before a dataset was registered: record what is already built, without re-running it. For the thematic layers it re-labels the existing version with its content hash, so nothing is reloaded |

Datasets: `admin_boundaries`; the thematic layers `dams`, `stations`, `flood_zones`, `drought_points`,
`saltwater_intrusion`, `flood_generation`, `lakes` and `rivers`, each loaded from the GeoJSON under
`packages/atlas-data/data/seeds` and keyed to the file's content, so an unchanged file never creates a new
version; then `basemap`, `reference_entities`, `dem`, `contours` (plus the synthetic `demo`).
The runbooks under `docs/runbooks/` describe what each dataset is and where it comes from.

`atlas:up` never recreates or stops a service that is already running, so it is safe to run on a
machine with a stack up. `npm run atlas:up -- --compose <file>` points it at another compose file, and it
accepts the build flags `--only`, `--except`, `--force` and `--supersede-edits` (`atlas:build` takes `--compose` too). A second clone on the same machine needs its own compose project name and ports first: see "A second stack on one machine" in `docs/runbooks/README.md`. To run one script by hand inside the tools image:
`docker compose -f infra/docker-compose.yml --profile tools run --rm -T --no-deps tools <argv>`.
Scripts read the GeoServer password from the environment (`infra/.env`, through the compose service), never from argv.

To stop the stack: `docker compose -f infra/docker-compose.yml --env-file infra/.env down`
(add `-v` only if you want to delete the database).

> `infra/.env` holds secrets and is git-ignored. Never commit it; only `infra/.env.example` is tracked.
> The web app's public viewer works with just the frontend and GeoServer; to **log in as an admin** the API
> must also be running. The API's CORS is locked to the web origin (`http://localhost:5173` by default; set
> `CORS_ORIGIN` in `apps/api/.env` if you change the Vite port). `npm run build:web` type-checks and builds the
> frontend; `npm run lint:web` runs oxlint.

### Demo / SSO account

`atlas:up` also stands up Keycloak (`infra/docker-compose.platform.yml`) and seeds one demo user via
`infra/platform/keycloak/webatlas-realm.json`, imported from `KC_DEV_USERNAME` / `KC_DEV_EMAIL` /
`KC_DEV_PASSWORD` in `infra/.env` (realm import only happens once, on that container's first start).
Use it with **Đăng nhập một lần** (single sign-on) in the login dialog:

| | |
|---|---|
| Username | `demo` (from `KC_DEV_USERNAME`) |
| Email | `demo@webatlas.local` (from `KC_DEV_EMAIL`) |
| Password | `KC_DEV_PASSWORD` in `infra/.env` — not committed; see that file on the machine running the stack |

It has the `admin` role plus `dieu-phoi` (opens the Dagster orchestration UI). Keycloak itself at
`http://localhost:8180`, admin console login from `KC_ADMIN_PASSWORD` in `infra/.env`.

### Workspace worker (personal-map import/export)

Imports and exports of personal maps are jobs the API queues in `workspace.jobs`; a Python worker
(`packages/atlas-data/tools/workspace/worker.py`, in the `atlas-tools` image) runs them. The API and the worker share
one file store, the git-ignored `var/workspace-files` (the API's default `WORKSPACE_FILES_DIR`; the worker sees it as
`/repo/var/workspace-files`). Without a running worker, jobs stay `queued`.

```bash
docker compose -f infra/docker-compose.yml --profile worker up -d worker    # start it (restarts with Docker)
docker compose -f infra/docker-compose.yml --profile worker logs -f worker  # follow it
docker compose -f infra/docker-compose.yml --profile worker stop worker     # stop it
# Run at most one queued job, then exit:
docker compose -f infra/docker-compose.yml --profile tools run --rm -T --no-deps tools python3 packages/atlas-data/tools/workspace/worker.py --once
```

Its tests are plain scripts that print `ok` / `FAIL`; run each `packages/atlas-data/tools/workspace/test_*.py` in the
image (the DB stack must be up):

```bash
docker compose -f infra/docker-compose.yml --profile tools run --rm -T --no-deps tools python3 packages/atlas-data/tools/workspace/test_worker.py
```

The end-to-end test through the API and the real worker is opt-in (it is skipped in `npm run test:api`). It needs the
DB stack up and the `atlas-tools` image built, and no other job queued; stop the `worker` service first so it does not
take the test's jobs. It writes to `var/workspace-files` and removes only its own files.

```bash
WORKER_E2E=1 npm run test -w @webatlas/api -- workerE2E            # bash
$env:WORKER_E2E='1'; npm run test -w @webatlas/api -- workerE2E     # PowerShell
```

The personal-maps flow is checked in a real browser by `apps/web/scripts/verify-personal-maps.mjs`, at 1440×900 and
768×900. With the `worker` profile up, the API and `npm run dev:web` running, it signs in as an owner and a recipient
(two existing accounts, from the environment only: `VERIFY_OWNER_EMAIL` / `VERIFY_OWNER_PASSWORD`,
`VERIFY_RECIPIENT_EMAIL` / `VERIFY_RECIPIENT_PASSWORD`), creates the map `Kiểm thử P3c`, uploads a GeoJSON and a
GeoTIFF it writes into `--out` and checks that both draw, opens the GeoJSON layer's table (filters it, selects a row
and checks the yellow ring on the map, selects a feature on the map and checks its row, edits a value in the form beside
the rows), draws a polygon from a layer's table, exports a zipped Shapefile in VN-2000 /
Đà Nẵng and opens the zip, shares the map, lets the recipient copy it, revokes the share and checks that the recipient
loses the map. It prints one `PASS` / `FAIL` line per step, saves screenshots and the download in `--out`, and exits 1
on any `FAIL`. At the end it deletes through the API what it made (the export jobs, the maps, the copy, the uploads);
the exported zips and the rasters' COGs are left to `workspace:cleanup`, like any deleted export. A run takes about
four minutes, a minute of it waiting between the two widths for the API's rate limit (100 requests a minute per address).

```bash
npm run verify:personal-maps -w @webatlas/web -- --out <dir>              # both widths
npm run verify:personal-maps -w @webatlas/web -- --out <dir> --only 768   # one width
```

`apps/web/scripts/verify-dictionary.mjs` (`npm run verify:dictionary -w @webatlas/web -- --out <dir>`, same widths,
`--only` and `VERIFY_OWNER_EMAIL` / `VERIFY_OWNER_PASSWORD`, which must be an admin) checks that the data dictionary
reaches the screen: in an edit copy of `dams` the table header, cells, conditions and form use the dictionary's labels,
value names and MW, and the dams legend reads `Nhỏ (< 200 MW)`; the ⓘ sheet, the `/du-lieu` pages and their CSV
template work, and the layer page prints whole (code values open, every row, more than one A6 page); a staff edit of the `wattage_mw` label in `/quan-ly/tu-dien` reaches the table header and the form, and
*Khôi phục mặc định* brings it back (the history keeps both rows). At the end it deletes its map and restores the label
through the API, even when a step failed; it pauses 65 s between the two widths for the API's rate limit.

### Workspace cleanup

`npm run workspace:cleanup -w @webatlas/api` must be scheduled (daily is enough): nothing else removes expired
files, so without it exports are never deleted after their 7 days. Each run notices inactive maps, discards orphan
drafts and removes the files whose `delete_after` has passed (exports, an archived map's originals after 90 days,
the COGs of deleted raster layers); it only ever deletes files that a `workspace.files` row names. `--archive` also
archives noticed maps (not before P4 delivers the notices). Orphan files in the store (no row, older than 24 h: what a
crash leaves) are handled only on request: `--reconcile` lists them (path, size, age) and deletes nothing;
`--reconcile --apply` deletes them. Reconciliation refuses, deletes nothing and exits 1 when `WORKSPACE_FILES_DIR` is
relative, when `workspace.files` has no rows at all, or when the orphans are more than 50 files or 20 % of the store's
files; that usually means `DATABASE_URL` and `WORKSPACE_FILES_DIR` point at a database and a store that do not belong
together. Check that first; `--force` lifts only the 50-file / 20 % guard. The API and the worker both refuse a
relative `WORKSPACE_FILES_DIR` at start.

## API surface

```
POST   /api/auth/login                 → { token, user }
GET    /api/auth/me                     → current user                       [auth]
GET    /api/users                       → list users                         [users.manage]
PUT    /api/users/:id/groups            → set a user's access groups         [users.manage]
POST   /api/users                       → create user                        [admin]
PUT    /api/users/:id                   → update user                        [admin]
DELETE /api/users/:id                   → delete user                        [admin]
GET    /api/access-groups[/:id/members] → access groups (jurisdiction + permission set) and their members   [users.manage]
POST|PUT|DELETE /api/access-groups[/:id] → create, update, delete an access group                         [admin]
GET    /api/layers                      → editable-layer catalog (metadata)
GET    /api/layers/unassigned           → features with no managing unit     [feature.update]
GET    /api/layers/:key/features?province=&ward= → GeoJSON of the ACTIVE version, filtered   [auth]
POST   /api/layers/:key/features        → create feature                     [feature.create + submission.review on the managing unit]
PUT    /api/layers/:key/features/:id    → update feature                     [feature.update + submission.review on the managing unit]
DELETE /api/layers/:key/features/:id    → delete feature                     [feature.delete + submission.review on the managing unit]
GET    /api/features/:layerKey/:id/geometry → simplified GeoJSON geometry (public)
POST   /api/analysis/:op                → buffer | select_within | nearest | elevation_profile | zonal_elevation (public, 60/min)
GET    /api/admin-units?level=province|ward&province= → administrative units with extents (public)
GET    /api/admin-units/tree            → the three-level unit tree: country, provinces, wards (public)
POST   /api/admin-units/suggest         → suggested managing unit for a geometry (public)
GET    /api/tiles/versions | /api/tiles/:layer/:z/:x/:y → vector tiles of the active versions (public)
GET    /api/scenarios[/:id[/impacts|/plan|/roads|/frames/:hour]] → flood scenarios (public)
GET    /api/elevation?lon=&lat=         → DEM height at a point (public, 600/min)
GET    /api/search?q=                   → named entities across layers (public)
GET    /api/reference/layers            → reference-layer catalog (public)
GET    /api/reference/:layer/entities[/:entityId] → named reference entities (public)
POST   /api/roi/resolve                 → resolve the analysis region (ROI) — area, line or point (public, 120/min)
POST   /api/assistant/messages          → map assistant (LLM) turn               [auth, rate-limited per user]
GET    /api/dictionary                  → data dictionary: every layer, attribute and listed value, with an ETag (public)
GET    /api/dictionary/:layer           → one layer's dictionary entry (public)
GET    /api/dictionary/:layer/template.csv|.gpkg → empty upload template with the layer's columns (public)
GET    /api/dictionary/history?layer=&attribute=&limit= → dictionary edits, newest first   [dictionary.manage on VN]
PATCH  /api/dictionary/:layer[/:attribute] → edit wording, display units, retirement; a stored-unit correction with its valid-from date   [dictionary.manage on VN]
POST   /api/dictionary/:layer[/:attribute]/restore → put named fields back to the code default   [dictionary.manage on VN]
POST   /api/dictionary/:layer/:attribute/values      → add a code to an open list        [dictionary.manage on VN]
PATCH  /api/dictionary/:layer/:attribute/values/:code[/restore] → edit or restore a listed value   [dictionary.manage on VN]
POST   /api/dictionary/:layer/:attribute/stored-unit/preview → five values before and after a stored-unit correction   [dictionary.manage on VN]
GET|POST|PATCH|DELETE /api/workspace/maps[/:mapId[/...]] → personal maps: layers, features, table query, raster, copy, shares   [auth; owner or share]
POST|GET|DELETE /api/workspace/uploads[/:fileId] → uploaded files                          [auth]
POST   /api/workspace/maps/:mapId/imports|exports → queue an import or export job (GPKG, GeoJSON, zipped SHP; WGS 84 or VN-2000)   [auth]
GET|DELETE /api/workspace/jobs[/:jobId[/download]] → job status, download, removal           [auth]
GET    /api/workspace/share-targets     → users and groups a map can be shared with   [auth]
GET    /api/workspace/admin/summary     → storage and job summary             [admin]
GET    /api/catalogue/search?q=&kind=&page= → catalogue entries (GeoNode) the caller may see: published ones, plus their own unpublished uploads
GET    /api/catalogue/:id               → one entry (404 when the caller may not see it)
GET    /api/catalogue/:id/wms           → map-image proxy of one entry: GetMap, GetLegendGraphic, GetFeatureInfo only, LAYERS forced to the entry (6000/min)
POST   /api/catalogue/uploads           → time-series upload: .zip .tif .tiff .nc .hdf up to 2 GB (.csv times table up to 1 MB), outside the quota   [auth, SSO]
POST   /api/catalogue/timeseries        → queue a timeseries_import job for an upload (worker → ImageMosaic → GeoNode entry)   [auth, SSO]
POST   /api/catalogue/:id/copy          → "Sao vào Bản của tôi": import a vector or single-raster entry into one of the caller's maps   [auth]
```

The catalogue, the time slider and the time-series import are described in
[docs/runbooks/catalogue-timeseries.md](docs/runbooks/catalogue-timeseries.md); a personal map keeps catalogue
entries as links (`POST /api/workspace/maps/:mapId/layers` with `kind: 'catalogue'`).

Every dictionary edit carries the entry's `expectedRevision` (served by `GET /api/dictionary/:layer`); a stale
revision answers 409 `DICTIONARY_CHANGED`. `dictionary.manage` counts only when the holder's jurisdiction includes `VN`;
admins pass.

Passwords are argon2-hashed; JWTs are signed from `JWT_SECRET` with a short expiry; every
write is recorded in `app.audit_log`; geometry is validated in PostGIS before writes.

## Workspace scripts (repo root)

| Script | Action |
|---|---|
| `npm run dev:web` | Start the frontend dev server |
| `npm run build:web` | Build the frontend |
| `npm run lint:web` | Lint the frontend |
| `npm run build:shared` | Build `@webatlas/shared` |
| `npm run test:shared` | Run `@webatlas/shared` tests (Vitest) |
| `npm run migrate` | Apply DB migrations. Then run `npm run dictionary:sync -w @webatlas/api` (`atlas:up` does both) |
| `npm run atlas:up` | Onboarding: check the machine, start the stack, build the tools image, migrate, sync the data dictionary, build and verify every dataset (accepts `--compose <file>`, `--only`, `--except`, `--force`, `--supersede-edits`) |
| `npm run atlas:status` | Show what is built, stale, missing or failed, and the next command |
| `npm run atlas:build` | Build datasets (`--only <id>`, `--except <id>`, `--force <id>`, `--supersede-edits <layer>`, `--compose <file>`); one build per database at a time |
| `npm run atlas:verify` | Check the atlas actually serves |
| `npm run atlas:adopt` | Record an already-built machine in the registry without re-running it |
| `npm run atlas:seed` | Load the committed seed data without building: for CI and a test database (no GeoServer, no build state). The API test run does this itself |
| `npm run test:api` | Run the API test suite (needs the DB stack up) |
| `npm run test:versioning` | Run the versioning package's tests (needs the DB stack up and seeded) |
| `npm run test:api:live` | API tests that call the real LLM (needs an API key) |
| `npm run test:web` | Run the frontend tests |

API-workspace scripts (run with `-w @webatlas/api`): `dev`, `start`, `create-admin`,
`migrate:up`, `migrate:down`, `dictionary:sync`, the build steps the registry runs for you (`reference:build`, `contours:generate`), and
`rivers:hierarchy`, a read-only check of the river hierarchy. Pipeline tests: `npm run test -w @webatlas/atlas-data`.

After applying migrations by hand, run `npm run dictionary:sync -w @webatlas/api` (`atlas:up` runs it for you right after
migrating). It copies the data dictionary from `packages/shared` into the `app.dictionary_*` tables, keeping staff edits
the code still allows; without it `GET /api/dictionary` is empty and every template request answers 404. A second run in a
row changes nothing. `npm run dictionary:sync -w @webatlas/api -- --dry-run` prints what a real run would add, update, retire and revert, and writes nothing.

## Regenerating administrative boundaries

`packages/atlas-data/data/seeds/provinces-34.geojson` (34 tỉnh sau sáp nhập, cả nước) và
`wards-region.geojson` (xã của 6 tỉnh trong vùng công tác) là generated
artifact đã commit — không cần chạy lại để chạy app.

Nguồn: [thanglequoc/vietnamese-provinces-database](https://github.com/thanglequoc/vietnamese-provinces-database)
(MIT), dữ liệu gốc từ NXB Tài nguyên – Môi trường và Bản đồ (Bộ NN&MT).

Chạy lại khi ranh giới hành chính thay đổi:

```bash
node packages/atlas-data/tools/fetch-boundaries.mjs
```

Hình học được đơn giản hóa (Douglas–Peucker tol 0,0001 ≈ 11 m, toạ độ làm tròn
5 chữ số). Bước này bắt buộc: dữ liệu xã thô là 157 MB, sau xử lý còn ~10 MB.
Sai số 11 m nằm dưới nửa pixel ở mức zoom tối đa của app (1:100.000).

## Regenerating OSM water data

`packages/atlas-data/data/seeds/osm-rivers-region.geojson` và
`osm-lakes-region.geojson` là generated artifact đã commit — không cần chạy lại
để chạy app.

Nguồn: OpenStreetMap qua Overpass API, giấy phép **ODbL** (bắt buộc ghi công
"© OpenStreetMap contributors").

OSM là nguồn `rivers`/`lakes` duy nhất (không còn `thuyhe.geojson` — xem
"Project status"). Việc nạp vào cơ sở dữ liệu do sổ đăng ký làm: tệp seed đổi nội dung thì tập dữ liệu
tương ứng (`lakes`, `rivers`) tự thành cũ, và `npm run atlas:build` nạp nó thành một phiên bản mới rồi công bố lại.
Nếu lớp đó đang có chỉnh sửa của người quản lý, lệnh dừng lại và nêu cờ `--supersede-edits <lớp>` thay vì che mất
chỉnh sửa.

Toàn bộ pipeline tái tạo dữ liệu OSM, theo đúng thứ tự (có các ràng buộc thứ tự
bắt buộc — xem danh sách ngay dưới):

```bash
node packages/atlas-data/tools/fetch-osm-waterways.mjs      # 1. tải thô từ Overpass (không commit)
node packages/atlas-data/tools/explore-osm.mjs              # 2. xem phân bố tag đã đổi chưa
node packages/atlas-data/tools/report-dam-crosscheck.mjs    # 3. đối chiếu đập OSM vs danh mục (chỉ sinh báo cáo)
node packages/atlas-data/tools/build-osm-seeds.mjs          # 4. chuyển thành file seed
node packages/atlas-data/tools/clip-to-region.mjs           # 5. cắt xuống vùng công tác
npm run atlas:build                                # 6. nạp các tệp seed đã đổi thành phiên bản mới và công bố lại
```

**Ràng buộc thứ tự bắt buộc:**

- **Bước 2 trước bước 4** — luôn chạy `explore-osm.mjs` và đối chiếu với bảng
  ánh xạ trong `packages/shared/src/osm-water.ts`: nếu OSM xuất hiện giá trị
  tag mới đáng kể, cập nhật bảng trước khi nạp.
- **Bước 3 trước bước 5** — `clip-to-region.mjs` ghi đè
  `packages/atlas-data/data/seeds/dams.geojson` **tại chỗ** (cắt xuống vùng công
  tác). `report-dam-crosscheck.mjs` cần bản đầy đủ (toàn quốc) để đối chiếu
  đúng; nó có fallback đọc từ `git show HEAD:` nếu file trên đĩa đã bị cắt,
  nhưng fallback đó chỉ in cảnh báo ra console chứ không chặn chạy sai — chạy
  đúng thứ tự để khỏi phụ thuộc fallback.
- **Bước 6 tự lo thứ tự** — `rivers` và các lớp khác đều phụ thuộc `admin_boundaries`; sổ đăng ký
  dựng theo đúng thứ tự phụ thuộc và chỉ nạp lại những tập có tệp đổi nội dung.

Các version cũ (kể cả HydroSHEDS `thuyhe.geojson`) được dọn tự động từ S1: `pruneVersions`
chạy sau mỗi lần kích hoạt và trong `atlas:seed`/`atlas:build`, giữ chuỗi đang hoạt động, hai
lần nạp gần nhất và các version được ghim. Không còn lệnh dọn thủ công.

## Regenerating HydroSHEDS seed data

The lakes/reservoirs seed `packages/atlas-data/data/seeds/hydrolakes-vn.geojson` (clipped to the
Vietnam bbox `102 8 110 24`, lon/lat) and the river-reach seed `hydrorivers-region.geojson`
(whole reaches intersecting the six working provinces) are derived from the upstream
HydroSHEDS datasets and committed as generated artifacts — you don't need to regenerate them
to run the app. Regenerate only when refreshing to a newer upstream release.

`hydrorivers-vn.geojson`, next to them, is **superseded**: it has no `NEXT_DOWN`, so it cannot
carry the river network's topology, and nothing loads it. It is kept in git for history only.

To regenerate:

1. Download the upstream shapefiles:
   - **HydroLAKES v1.0 polygons** — https://www.hydrosheds.org/products/hydrolakes
     (direct: `https://data.hydrosheds.org/file/hydrolakes/HydroLAKES_polys_v10_shp.zip`, ~800 MB)
   - **HydroRIVERS v1.0 (Asia region)** — https://www.hydrosheds.org/products/hydrorivers
     (direct: `https://data.hydrosheds.org/file/HydroRIVERS/HydroRIVERS_v10_as_shp.zip`, ~90 MB)
2. Unzip both. The clipper needs the Python geo toolchain, which lives in the `atlas-tools` image; if you
   run the script directly on the host instead, install it there first (`pip install geopandas shapely pyproj fiona`,
   **only for running this maintainer script outside the container**).
3. Run the prep script against the unzipped `.shp` files:
   ```bash
   packages/atlas-data/tools/prep-hydrosheds.sh /path/to/HydroLAKES_polys_v10.shp /path/to/HydroRIVERS_v10_as.shp
   ```
   This writes `hydrolakes-vn.geojson` and `hydrorivers-region.geojson` into
   `packages/atlas-data/data/seeds/`. Lakes carry `Hylak_id, Lake_name, Lake_type, Lake_area,
   Vol_total, Shore_len`. Reaches carry `HYRIV_ID, NEXT_DOWN, MAIN_RIV, ORD_STRA, LENGTH_KM`,
   at every stream order (13,045 reaches, 3.4 MB with coordinates rounded to 5 decimals):
   `NEXT_DOWN` is the downstream link the river hierarchy is built on, so no order may be
   filtered out without cutting the network. Then run `npm run atlas:build`: the `rivers` dataset
   is keyed to the content of its two files, so a changed file is loaded as a new version, and
   activation rebuilds the hierarchy and runs its gates. Nothing has to be renamed by hand.

## Project status

The build-out is phased. Each plan produces working, testable software on its own.

- [x] **Plan 1 — Monorepo + infrastructure foundation** (workspaces, `@webatlas/shared`, PostGIS + GeoServer via Docker Compose).
- [x] **Plan 2 — DB migrations + seeds + GeoServer publication** (WFS serves the 7 thematic layers).
- [x] **Plan 3 / 3b — Frontend WFS data-source swap + MVP/Feature-Sliced refactor** (read-only viewer).
- [x] **Plan 4 — Fastify API control plane** (global middleware, typed errors, JWT auth, RBAC, user CRUD + audit).
- [x] **Plan 5 — Layers feature CRUD API** (layer registry, generic GeoJSON CRUD, geometry validation, audit).
- [x] **Plan 6 — Frontend admin auth foundation** (apiClient, session/login, RequireRole guard).
- [ ] **Plan 7** — Admin map editing UI (draw/modify/delete + attribute forms → API → WFS refetch). Chưa triển khai; đây không còn là mốc kế tiếp.
- [x] **Vùng công tác + OSM waterways + ranh giới 34 tỉnh** (dữ liệu chuyên đề giới hạn trong 6 tỉnh Nam Trung Bộ & Tây Nguyên; sông/hồ từ OpenStreetMap có tên riêng; ranh giới hành chính sau sáp nhập 01/7/2025).
- [x] **Plan A — Cải tổ giao diện** (thanh biểu tượng thay bảy panel nổi, bảng lớp/chú giải chạy trên dữ liệu thật, lớp lệnh bản đồ dùng chung `MapCommand`).
- [x] **Plan B — Trợ lý bản đồ** (LLM phía máy chủ hỏi đáp tiếng Việt, đo đạc bằng PostGIS, điều khiển bản đồ bằng ngôn ngữ tự nhiên). Xem [runbook](docs/runbooks/map-assistant.md). Đã chạy kiểm tra với khoá API thật ngày 14/09/2026: lần đó phát hiện và sửa lỗi mô hình tự bịa toạ độ địa danh (thêm công cụ `locate_place`); chi tiết ở mục "Lần chạy kiểm tra đầu tiên" trong runbook.
- [x] **Đường đồng mức và DEM** (độ cao theo con trỏ, ô đọc số trên bản đồ, `elevation_profile` / `zonal_elevation`). Xem [runbook DEM](docs/runbooks/elevation-dem.md) và [đường đồng mức](docs/runbooks/terrain-contours.md).
- [x] **Phản hồi giám sát** (chỉ quản trị viên được ghi, cập nhật dữ liệu qua trợ lý, thao tác phân tích, in ấn, hệ quy chiếu).
- [x] **Mô hình thực thể, giai đoạn 1–4**: ranh giới hành chính và đóng dấu mã tỉnh/xã lên mọi đối tượng; lớp tham chiếu, thực thể có tên và tìm kiếm; topology sông và phân cấp ba cấp; vùng phân tích (ROI) là đối tượng hạng nhất cùng thanh công cụ phân tích ([hướng dẫn](docs/runbooks/vung-phan-tich.md)). Giai đoạn 5 chưa làm.
- [x] **Sổ đăng ký dữ liệu — kế hoạch 1, A và B** (`packages/atlas-data`: `atlas:build` / `atlas:status`, dựng lại theo chuỗi phụ thuộc, các stage `run` / `fetch-http` / `publish-geoserver`; ảnh Docker công cụ, `atlas:up` dựng và kiểm chứng mọi thứ từ bản clone mới, `atlas:verify`, `atlas:adopt`). Các [runbook](docs/runbooks/README.md) mô tả từng tập dữ liệu. Kế hoạch C (`packages/versioning`, `load-geojson`, bỏ các lệnh cũ) là bước kế tiếp.
- [x] **Tải lên, chỉnh sửa và phân quyền — P1 đến P3c** ([đặc tả](docs/superpowers/specs/2026-10-19-map-upload-edit-rbac-design.md)): quyền theo cấp hành chính (nhóm truy cập = phạm vi + bộ quyền; mỗi đối tượng có đơn vị chủ quản); bản nháp bền; bản đồ cá nhân trong schema `workspace` (vẽ, bản sửa của lớp chính thức, chia sẻ, nhập/xuất GPKG, GeoJSON, SHP với WGS 84 hoặc VN-2000 qua worker); mục *Bản của tôi* trên bản đồ; bảng thuộc tính của lớp cá nhân với lọc và chọn hai chiều trên bản đồ ([đặc tả](docs/superpowers/specs/2026-10-24-personal-layer-table-design.md)).
- [x] **Từ điển dữ liệu — kế hoạch A, B, C** ([đặc tả](docs/superpowers/specs/2026-10-24-data-dictionary-design.md)): tên, định nghĩa, đơn vị lưu và đơn vị hiển thị cho từng lớp, thuộc tính và giá trị; nhãn và đơn vị trong bảng, biểu mẫu, popup, chú giải, số đọc và trợ lý; nút ⓘ trên dòng lớp, trang *Dữ liệu* (`/du-lieu`, `/du-lieu/:lớp` với tệp mẫu CSV/GPKG và bản in); mục *Từ điển dữ liệu* trong Quản lý (`/quan-ly/tu-dien`, cho người có quyền `dictionary.manage` trên cả nước): sửa, khôi phục mặc định, lịch sử, danh sách giá trị mở, hiệu chỉnh đơn vị lưu có ngày hiệu lực. **Còn mở:** khi biểu mẫu tải lại sau một lần lưu khác, phần đang gõ được giữ nhưng không còn gắn với phiên bản đã gõ, nên lần *Lưu* sau có thể ghi đè chỉnh sửa vừa lưu của người khác mà không báo; cần sửa trước khi cán bộ dùng mục này.
- [x] **S1 — Danh mục lên bản đồ** ([đặc tả](docs/superpowers/specs/2026-11-10-catalogue-live-forecast-design.md), mục 1–2; [sổ tay vận hành](docs/runbooks/catalogue-timeseries.md)): tìm trong Danh mục GeoNode từ *Thêm dữ liệu → Từ Danh mục* và thêm thành lớp; thanh thời gian chung cho các lớp chuỗi thời gian (mưa lưới, độ sâu ngập HEC-RAS) với giá trị khi rê chuột; tải chuỗi thời gian lên (GeoTIFF theo thời gian, NetCDF, HEC-RAS `.hdf`) thành mục chưa duyệt của chính người tải; *Sao vào Bản của tôi* cho mục vector và raster đơn; liên kết Danh mục trong bản đồ cá nhân. Đã chạy đầu cuối với tệp HEC-RAS và MSWEP thật ngày 10/11/2026 (`npm run verify:catalogue -w @webatlas/web`).
- [x] **Công cụ phân tích, A1–A3** ([thiết kế](docs/superpowers/specs/2026-11-16-analysis-tools-refresh-design.md)): giao diện mới và menu theo nhóm, mở công cụ bằng Ctrl K; thống kê theo tỉnh/xã, mật độ (lục giác, ô vuông, xã), gắn thuộc tính, thay đổi giữa hai phiên bản, cơ sở gần nhất, vùng đệm nhiều vòng, khoảng cách; lớp trong *Bản của tôi* làm dữ liệu vào; lưu kết quả vào *Bản của tôi*; thống kê raster (giá trị, mật độ theo lớp hoặc ngưỡng) và độ dốc, hướng dốc từ DEM (bước dựng `terrain`). A4–A6 (thiên tai, lưu vực, chuỗi thời gian) chưa làm.
- [ ] **P4 — Nộp, duyệt và xuất bản** (bản đồ cá nhân → đã nộp → đã xuất bản hoặc trả lại) — mốc kế tiếp.
- [ ] **Tài liệu hoá lại kho** ([docs/superpowers/plans/2026-09-07-repo-redocumentation.md](docs/superpowers/plans/2026-09-07-repo-redocumentation.md)).

## Documentation

- **Design spec (backend/frontend/DB):** [docs/superpowers/specs/2026-07-10-webgis-water-resources-backend-design.md](docs/superpowers/specs/2026-07-10-webgis-water-resources-backend-design.md)
- **Auth foundation design:** [docs/superpowers/specs/2026-07-14-frontend-admin-auth-foundation-design.md](docs/superpowers/specs/2026-07-14-frontend-admin-auth-foundation-design.md)
- **Implementation plans:** [docs/superpowers/plans/](docs/superpowers/plans/)
