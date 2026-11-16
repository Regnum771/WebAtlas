# A2 hand-off: vector summaries, distances and personal layers (2026-11-16)

**Branch:** `feat/analysis-a2`, in the `.superpowers/wt-analysis` worktree, off `main` `83de933` (A1 merged).
**Plan:** `docs/superpowers/plans/2026-11-16-a2-vector-summaries-distances.md`
**Design:** `docs/superpowers/specs/2026-11-16-analysis-tools-refresh-design.md`

## What the user gets

Seven new tools in Vùng phân tích, plus two extended ones. All are on the menu and in Ctrl K.

**Trong vùng**
- Chọn trong vùng, now with the clipped length and area per layer.
- Thống kê theo đơn vị hành chính: by tỉnh or xã; count, length, area, or the sum or mean of a number field. Bars, a Bảng tab, and units shaded on the map.
- Mật độ: hexagons or squares of 1/2/5/10 km, or xã. Cells are toned with a legend. Too fine a grid is refused at once.
- Gắn thuộc tính: tỉnh, xã, elevation, nearest river and its distance, flood zone.
- Thay đổi giữa hai phiên bản: added, deleted and changed features inside the region, from the public version list.

**Khoảng cách**
- Gần nhất, now also over personal layers.
- Cơ sở gần nhất: shelters or a layer, with distance and bearing.
- Vùng đệm nhiều vòng: 2–5 rings, counted and measured per ring.
- Khoảng cách: *Chọn trên bản đồ* picks a point, an official feature or a personal one.

**Across the tools**
- Every layer choice lists the 8 official layers, then *Bản của tôi*: the user's own and shared vector layers. Rasters and catalogue links are listed but disabled, with the reason.
- A result with shapes can be saved to Bản của tôi, signed in, into a new map or one of the user's own.
- Xuất CSV exports the full table, with units in the headers.

## API

**Routes**
- `POST /api/analysis/:op` gains `admin_summary`, `density`, `enrich`, `version_changes`, `nearest_facility`, `rings` and `distance`. Sign-in is optional; a personal input needs it.
- `GET /api/layers/:key/versions` is public; drafts are left out.
- `POST /api/workspace/maps/from-features` (signed in): one free layer per geometry kind. At most 2,000 features. A bad shape gives 422, as for drawn features.

**How personal layers are read**
- `analysis/layerSource.ts` reads official layers, free layers and edit copies as one relation `(id, name, geom, props, province_codes, ward_codes)`.
- A stranger gets the map's own 404.
- The Trợ lý still sends `layerKeys` / `layerKey`; the schemas map those to official refs.

**Wire contract** (`packages/shared`)
- `AnalysisResult` gains `table`, `chart` and `legend`.
- `ResultGeometry` gains `tone` (0–4). Toned items have their own budget (2,000 items, 80,000 vertices); the untoned caps for the Trợ lý are unchanged.

**Op timeouts**
- `admin_summary`, `density` and `version_changes`: 10 s.
- `enrich`: 15 s, synchronous.
- All others: 5 s.

The design wanted long runs as jobs. That path is deferred to A3, which builds the job path for rasters.

## Colour

The sequential ramp is the new tokens `seq-0`…`seq-4`, orange, in `packages/theme/tokens.json`.
- Tones 1–4 were validated with the dataviz palette script as an ordinal ramp: one hue, monotone, and a light end of 2.32:1 on the surface.
- Tone 0 means "nothing" and recedes.
- Blue was avoided because it reads as water, and violet because it is flood depth.
- Regenerating the theme also adds these variables to the Keycloak, GeoNode and Dagster CSS. They are unused there, and reach the live stack when this merges.

## Checks

Run once each, with the worktree servers (see below).

| Check | Result |
|---|---|
| API | Full suite at the Task 8 checkpoint: 984 pass, 2 scenario-frame tests fail without `FLOOD_FRAMES_DIR` (13/13 pass with it). After that: `a2.test.ts` 30/30, `common.test.ts` 3/3. |
| `npm run test:web` | 226 files, 1698 tests pass |
| `npm run lint:web` | the same 12 warnings as `main` |
| `npm run build:web` | passes |
| `verify:analysis` | 58 PASS. Check 18 (signed in) is SKIPPED: **not built yet**. |
| `verify:map-shell` | 66 PASS, 3 SKIPPED (signed in), unchanged |

## Found and fixed on the way

- **Below 1100 px, the dock drawer pushed an open tool menu off the stage.** This was a K3/K4 issue, made visible because every result opens the dock. The drawer and a tool menu now take turns (`MapScreen`).
- **Ring distances:** a decimal comma ("0,5; 2") was split as two numbers.
- **Legends with few distinct values** had repeated class ranges.
- **Densities were rounded to 2 decimals**, flattening them; they now keep 3 significant figures.

## Running the worktree

The worktree needs its own workspace links, because `@webatlas/shared` is consumed from its `dist`:

```bash
mkdir -p node_modules/@webatlas
ln -sfn ../../packages/shared node_modules/@webatlas/shared   # and api, web, versioning, theme, atlas-data
mkdir -p apps/api/node_modules && ln -sfn /home/ngoquockhanh/webatlas/apps/api/node_modules/pbf apps/api/node_modules/pbf
(cd packages/shared && npm run build)
```

Then the servers from the A1 hand-off: API on 13002 with `FLOOD_FRAMES_DIR`, Vite on 5177.

## Open

- **`verify:analysis` check 18:** signed in, personal layers in the picker, and *Lưu vào Bản của tôi* end to end, with cleanup of the saved map. The API side is covered by `a2.test.ts`.
- **Deferred to later sub-projects:**
  - the shelters' flooded flag (A4, C3);
  - the slope, scenario-depth and catchment columns in Gắn thuộc tính (A3, A4, A5);
  - the jobs path for long runs (A3).
- **Imported free layers** declare no fields, so the field picker offers no sums for them, although the API accepts them.
