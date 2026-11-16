# A2: vector summaries, distances and personal layers, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** seven new tools and two extended ones, all on the region (ROI), in the dock's Phân tích tab, with personal vector layers as inputs and geometry results savable to Bản của tôi.

| Id | Tool | Kind |
|---|---|---|
| E1 | Chọn trong vùng: clipped length and area totals | extended |
| E2 | Thống kê theo đơn vị hành chính | new |
| E3 | Mật độ | new |
| E4 | Gắn thuộc tính | new |
| E5 | Thay đổi giữa hai phiên bản | new |
| F1 | Gần nhất: personal layers | extended |
| F2 | Cơ sở gần nhất | new |
| F3 | Vùng đệm nhiều vòng | new |
| F4 | Khoảng cách | new |

**Spec:** `docs/superpowers/specs/2026-11-16-analysis-tools-refresh-design.md`, the tools E1–E5 and F1–F4, G2's vector half, A-7, "Shared rules", and sub-project A2.

**Architecture:**
- **One route.** Every new op is an entry in `apps/api/src/modules/analysis/ops/index.ts`, run through `POST /api/analysis/:op` on the analysis pool, inside a READ ONLY transaction with a statement timeout.
- **Optional sign-in.** The route gains `authenticateOptional`. An op that reads a personal layer needs the user, and the map's read access (`workspace/access.ts` `assertCanRead`). Anyone else gets the map's 404.
- **Layer sources.** A *layer source* (`analysis/layerSource.ts`) turns a layer reference into a SQL relation with the same columns for every kind:
  - an official layer's `_active` view;
  - a free layer's `workspace.features`;
  - an edit copy's `workspace.edit_copy_rows(...)`.

  Every op reads through it, so personal layers work everywhere at once.
- **The wire contract grows**, backward compatible:
  - `AnalysisResult` gains an optional `table` (columns + rows; Xuất CSV uses it when present), `chart` (one bar series) and `legend` (classes for a choropleth);
  - `ResultGeometry` gains an optional `tone` (0–4), which the map draws in a sequential palette.

  Existing ops and the Trợ lý's tools are unchanged.
- **Saving.** One new workspace endpoint takes a capped FeatureCollection and writes it as free layers, one per geometry kind, into a new or existing map of the caller's.

**Tech stack:** Fastify 5, zod, PostgreSQL 16 + PostGIS 3.4 (`ST_HexagonGrid`, `ST_SquareGrid`, geography), `@webatlas/versioning` (`changedFeatures`), React 19, the K2 primitives, Recharts through `ChartFrame`, vitest, puppeteer-core.

## Global Constraints

- **Region first.**
  - Every new op takes `roi` (`RoiSchema`) and resolves it with `resolveRoi`.
  - Ops that need an area call `requireArea`, so a point or line needs a radius, and the menu shows the reason (`toolAvailability`).
  - F2 and F4 accept any region kind.
- **Limits.**
  - Area ops over a region larger than 5,000 km² answer 400 `Vùng {n} km² vượt giới hạn 5.000 km² của {tool}.`
  - Rows (E2, E3): 2,000.
  - Features read per run: 20,000.
  - Enrich: 2,000 features.
  - Rings: 2–5, ascending, each at most 50 km.
  - Saved features: 2,000.

  A breach is 400 with a Vietnamese message that names the limit, before any heavy query runs.
- **Timeouts.** The op default stays 5 s. `OpDef.timeoutMs` lets E4 use 15 s and E3 10 s. Nothing else changes the pool.
- **Personal data.**
  - A personal reference without a signed-in user gives 401 `Đăng nhập để phân tích lớp cá nhân.`
  - Without read access to the map, it gives the map's 404.
  - A personal layer of kind `raster` or `annotation` gives 400 `Lớp này không phải lớp vector.` Rasters are A3.
- **Clipping.** Lengths and areas inside the region are measured on `ST_Intersection(geom, region)` as geography (metres, m²), reported in km and km². Shares are of the region's area.
- **Admin units.** They come from `admin.provinces` (34) and `admin.wards` (616), clipped the same way. Counting a point uses `ST_Intersects`; lines and polygons are split by unit boundaries.
- **Compatibility.** The assistant's tools keep calling `selectWithinOp` and `queryNearest` with `layerKeys` / `layerKey`. The schemas accept either the old fields or the new `layers` / `layer`; the old fields map to official references.
- **Web.**
  - The presenter/view split is unchanged.
  - Every chart has a table view and passes the dataviz validator.
  - Disabled tools stay focusable with their reason (A1).
  - Each converted file is added to Tailwind's `@source` list (A1 hand-off).
- **Where to work.** In the `.superpowers/wt-analysis` worktree, on `feat/analysis-a2`, with the worktree servers (Vite 5177, API 13002 with `FLOOD_FRAMES_DIR`). Run browser scripts **once per change**; they load the live GeoServer.
- **Text.** Code comments are in English. User copy is Vietnamese, exactly as written. Commit messages are in Vietnamese and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Checks before any claim of completion:**
  - `npm run test:api`, `npm run test:shared`, `npm run test:web`, `npm run lint:web`, `npm run build:web`;
  - `npx tsc -p apps/api/tsconfig.json --noEmit`;
  - `verify:analysis`, extended in Task 15;
  - `verify:map-shell`, with no new FAIL.

## Review Focus

1. **A personal layer leaking.** Through any op, any parameter, or an error message, a user who cannot read the map gets exactly the 404 a missing map gets. (Task 2)
2. **Totals that do not add up.** E2's units must sum to E1's clipped total, and E3's cells to the region total, within 0.5%. (Tasks 3–5)
3. **A heavy request that is not refused early.** A 20,000-cell grid, or enriching 50,000 features, is refused before the heavy SQL runs, not by the timeout. (Tasks 5, 6)
4. **The assistant breaking.** Its `select_within` and `nearest_features` tools keep their inputs and outputs. (Task 2)
5. **Saving the wrong thing.** The caller saves into their own map only, under the map's revision guard, as free layers that pass `draftOps`' geometry validation. (Task 11)

## File Structure

New, API:
- `apps/api/src/modules/analysis/layerSource.ts` (+ test)
- `apps/api/src/modules/analysis/ops/`
  - `adminSummary.ts`
  - `density.ts`
  - `enrich.ts`
  - `versionChanges.ts`
  - `nearestFacility.ts`
  - `rings.ts`
  - `distance.ts`
- `apps/api/src/modules/analysis/a2.test.ts`: integration suites with the fixtures below.
- `apps/api/src/modules/workspace/fromFeatures.ts` (+ test)

New, web:
- `apps/web/src/features/analysis/ui/LayerPicker.view.tsx`
- `apps/web/src/features/analysis/ui/ResultTable.view.tsx`
- `apps/web/src/features/analysis/ui/ResultBars.view.tsx`
- `apps/web/src/features/analysis/ui/ResultLegend.view.tsx`
- `apps/web/src/features/analysis/model/layerOptions.ts`
- `apps/web/src/features/analysis/model/saveResult.ts`

Changed:
- `packages/shared/src/analysis.ts`, `map-commands.ts`
- `apps/api/src/modules/analysis/` `schemas.ts`, `controller.ts`, `routes.ts`, `ops/index.ts`, `ops/selectWithin.ts`, `ops/nearest.ts`
- `apps/api/src/modules/layers/routes.ts`: `GET /api/layers/:key/versions`
- `apps/api/src/modules/workspace/routes.ts`
- `apps/web/src/features/analysis/` `model/tools.ts`, `model/registry.ts`, `model/useAnalysis.ts`, `model/csv.ts`, `ui/AnalysisParams.view.tsx`, `ui/AnalysisResultCard.view.tsx`, `index.tsx`
- `apps/web/src/features/roi/model/toolAvailability.ts`
- the map's result-geometry style (`features/map/model/…showGeometries`)
- `apps/web/scripts/verify-analysis.mjs`

---

### Task 1: The wire contract

- [ ] `ANALYSIS_OPS` adds:
  - `admin_summary`
  - `density`
  - `enrich`
  - `version_changes`
  - `nearest_facility`
  - `rings`
  - `distance`
- [ ] `LayerRef = { kind: 'official'; layerKey: EditableLayerKey } | { kind: 'personal'; mapId: string; layerId: string }`, with a zod schema in the API's `schemas.ts`.
- [ ] `AnalysisResult` gains:
  - `table?: { columns: { key: string; label: string; unit?: string; numeric?: boolean }[]; rows: Record<string, string | number | null>[] }`;
  - `chart?: { kind: 'bar'; label: string; unit?: string; categoryKey: string; valueKey: string }`, which points into `table`;
  - `legend?: { label: string; unit?: string; classes: { tone: 0 | 1 | 2 | 3 | 4; min: number; max: number }[] }`.
- [ ] `ResultGeometry.tone?: 0 | 1 | 2 | 3 | 4`. The command validator accepts it and nothing else new.
- [ ] Shared tests: the validator accepts a tone, rejects 5, and still accepts every old shape.
- [ ] Commit: `feat(shared): hợp đồng phân tích — bảng, biểu đồ cột, chú giải lớp, tone cho hình kết quả`

### Task 2: Layer sources, personal access, and F1/E1's inputs

- [ ] `layerSource(db, ref, user)` returns `{ from, params, label, geometryKind, nameSql, numericFields, ref }`.
  - `from` is a SQL relation exposing `id text`, `name text`, `geom geometry(4326)` and `props jsonb`. The SQL is built only from registry keys and validated uuids; values go through parameters.
  - Official: the `_active` view, with `props` from the layer's attribute columns.
  - Free layer: `workspace.features WHERE layer_id = $n`. `name` is the first `text` field of the layer's field list (or null); `numericFields` are its `number` fields.
  - Edit copy: `workspace.edit_copy_rows(...)` with the layer's draft, read as its resolved state. A gone draft gives 410 `Bản nháp của lớp này không còn.`
  - Raster or annotation: 400 (Global Constraints).
- [ ] Route: `authenticateOptional`. The controller passes `req.user` to `run(db, input, ctx)`; `OpDef.run` gains a third `ctx: { user: CurrentUser | null }`.
- [ ] `select_within` takes `layers: LayerRef[]` (1–10) or the old `layerKeys`. `nearest` takes `layer: LayerRef` or the old `layerKey`. Both read through `layerSource`. Personal rows carry `{ mapId, layerId, featureId }` instead of `layerKey`, so *Dùng làm vùng* on them uses the existing `source: 'drawn'` ROI with the feature's geometry.
- [ ] **E1.** `select_within` adds, per layer:
  - `Chiều dài trong vùng (km)` for lines;
  - `Diện tích trong vùng (km²)` and `Tỉ lệ diện tích vùng (%)` for polygons.

  These are clipped values, in the summary, after that layer's count.
- [ ] Tests:
  - official, free and edit-copy sources give the same columns;
  - **Review Focus 1:** another user's map gives 404 through `select_within` and through `nearest`, with the same body as a random uuid; no user gives 401;
  - a raster layer gives 400;
  - **Review Focus 4:** the assistant tool suites pass unchanged;
  - a hand-made line and polygon crossing the region's edge give clipped totals within 0.5% of `ST_Length` / `ST_Area` of the hand-computed clip.
- [ ] Commit: `feat(api): nguồn lớp cho phân tích — lớp cá nhân trong Chọn trong vùng và Gần nhất; tổng chiều dài, diện tích trong vùng`

### Task 3: E2, `admin_summary`

- [ ] Input:
  - `roi`;
  - `layer: LayerRef`;
  - `level: 'province' | 'ward'`;
  - `measure: 'count' | 'length' | 'area' | 'sum' | 'mean'`;
  - `field?: string`, required for `sum` and `mean`, and checked against `numericFields`.

  `length` needs lines and `area` needs polygons; otherwise 400 naming the geometry.
- [ ] SQL:
  1. Units intersecting the region, each clipped to it.
  2. Features joined with `ST_Intersects`.
  3. For length and area, the measure of `ST_Intersection(feature, clipped unit)` as geography. Points count once, in the unit that contains them (`ST_Intersects` with the unit; ties broken by unit code).
- [ ] Output:
  - `table`: unit, `Tỉ lệ trong vùng (%)` (the unit's area inside the region over the unit's area), and the measure;
  - `chart`: bars by measure, descending, the first 20 (the table holds all);
  - `summary`: the total and the unit count;
  - `geometries`: the clipped units, each with its tone (quintiles of the measure), plus `legend`.

  At most 2,000 rows.
- [ ] Tests (**Review Focus 2**):
  - a region across two provinces;
  - units sum to E1's total for count, length and area;
  - `sum` over `wattage_mw` on dams;
  - a bad field gives 400;
  - a personal free layer with a number field.
- [ ] Commit: `feat(api): Thống kê theo đơn vị hành chính (admin_summary)`

### Task 4: F3, `rings`

- [ ] Input: `roi` (any kind); `distancesKm`, 2–5 ascending values, each above 0 and at most 50; `layers: LayerRef[]` (1–5).
- [ ] Rings are the differences between successive geography buffers of the region (`ST_Buffer(geog, m)`), so ring *i* is the band between distance *i–1* and *i*, and the first ring includes the region itself. Per ring and layer: the count, plus clipped length or area.
- [ ] Output:
  - `table`: one row per ring;
  - `geometries`: the rings, toned by ring order;
  - `legend`;
  - `summary` with the totals.
- [ ] Tests: counts per ring on a fixture with points at known distances; bands do not overlap; a bad distance list gives 400.
- [ ] Commit: `feat(api): Vùng đệm nhiều vòng (rings)`

### Task 5: E3, `density`

- [ ] Input:
  - `roi` (area);
  - `layer: LayerRef`;
  - `cells: 'hex' | 'square' | 'ward'`;
  - `sizeKm: 1 | 2 | 5 | 10` (grid only);
  - `measure: 'count' | 'length' | 'area' | 'sum'`;
  - `field?`.
- [ ] Grids are built in EPSG:3857 with the cell size scaled by `1/cos(latitude of the region's centroid)`, so cells are about `sizeKm` on the ground. Cells are clipped to the region.
- [ ] **Review Focus 3:** the cell count is estimated first, from the region's area over the cell area. Above 2,000 the op answers 400 `Ô quá nhỏ cho vùng này: khoảng {n} ô (tối đa 2.000). Hãy chọn ô lớn hơn.`
- [ ] The value per cell is the measure divided by the cell's area inside the region (per km²); for `area`, it is the share in %. Empty cells are kept, at value 0, for the map.
- [ ] Classes are 5 quantile breaks over the non-zero cells; 0 is its own lightest tone. The output also carries a `legend`, the top 20 cells as `table`, and a `summary` with the cell count, maximum and mean.
- [ ] Timeout: 10 s.
- [ ] Tests:
  - the cells' values times their areas sum to the region total (**Review Focus 2**);
  - a fine grid on a large region gives 400 before running (the test asserts no statement ran beyond the estimate);
  - ward cells match `admin_summary`.
- [ ] Commit: `feat(api): Mật độ theo lưới lục giác, ô vuông hoặc xã (density)`

### Task 6: E4, `enrich`

- [ ] Input: `roi` (area); `layer: LayerRef`; `columns`, a subset of:
  - `province`
  - `ward`
  - `elevation`
  - `nearest_river`
  - `flood_zone`

  Slope, scenario depth and catchment are added by A3, A4 and A5.
- [ ] **Review Focus 3:** count the features in the region first; above 2,000, answer 400 `Có {n} đối tượng trong vùng (tối đa 2.000). Hãy thu nhỏ vùng.`
- [ ] Per feature, using its point on surface:
  - the tỉnh and xã names;
  - `ST_Value` on `basemap.dem_region`;
  - the nearest river from `water.rivers_active`, by KNN then a geography distance in km;
  - the `risk_level` of the intersecting `water.flood_zones_active` row, or `—`.
- [ ] Output: `table` with the feature name, then the chosen columns; `geometries` of the features (highlight); `summary` with the count and how many fell outside any flood zone. Timeout: 15 s.
- [ ] Tests: a fixture dam inside a fixture flood zone and ward; every column; the limit refusal.
- [ ] Commit: `feat(api): Gắn thuộc tính cho đối tượng trong vùng (enrich)`

### Task 7: E5, `version_changes` and the version list

- [ ] `GET /api/layers/:key/versions` is public, the newest 50, each `{ id, label, kind, createdAt, isActive, featureCount }`. Drafts are excluded (`draft_status IS NULL`).
- [ ] The op takes `roi` (area), `layerKey` (official only), `fromVersionId` and `toVersionId`. Both must be versions of that layer and not drafts; otherwise 400.
  - It runs `changedFeatures(db, layerKey, from, to)`, then reads both sides' resolved rows for those ids that intersect the region in either version.
  - Each change is added, deleted or changed. For a change, the output gives the attributes that differ (excluding `CONTENT_EXCLUDED_KEYS`) and `Đổi vị trí` when the geometry moved.
- [ ] Output: `table` (name, kind of change, attributes changed); `geometries` (after state as highlight, before state as input); `summary` with counts per kind. At most 2,000 rows.
- [ ] Tests:
  - two versions of a fixture layer, with one feature added, one moved, one renamed inside the region and one changed outside it (not listed);
  - a version of another layer gives 400;
  - the list endpoint excludes drafts.
- [ ] Commit: `feat(api): Thay đổi giữa hai phiên bản trong vùng (version_changes) và danh sách phiên bản`

### Task 8: F2, `nearest_facility`, and F4, `distance`

- [ ] `nearest_facility` takes `roi` (any kind; it measures from a point, or from the centroid of a line or area, like Gần nhất), `target: { kind: 'shelters' } | LayerRef`, and `k`, 1–25.
  - Rows: name, distance (km), bearing (8-point compass in Vietnamese: `Bắc`, `Đông Bắc`, …), and the shelter's `kind` when the target is shelters.
  - Lines from the origin to each.
  - Whether a shelter is flooded at the current hour belongs to A4 (C3).
- [ ] `distance` takes `roi` (from) and `to`, one of:
  - `{ point: [lon, lat] }`;
  - `{ feature: { layerKey, featureId } }`;
  - `{ personalFeature: { mapId, layerId, featureId } }`.

  It answers the geodesic distance between the two shapes (0 when they touch) and the closest points (`ST_ShortestLine` in 4326, measured as geography). Output: summary (`Khoảng cách (km)`, both labels); geometries (both shapes and the line, with a label).
- [ ] Tests: point to point against a known geodesic; point to polygon containing it gives 0; feature to feature matches the assistant's `distance_between`; another user's personal feature gives 404.
- [ ] Commit: `feat(api): Cơ sở gần nhất và Khoảng cách giữa hai đối tượng`

### Task 9: The menu entries and the layer picker

- [ ] **Generalise the tool model.**
  - `RoiTool` and `ROI_TOOLS` become the registry's tool ids.
  - `toolAvailability` covers the new ones:
    - E2, E3, E4 and E5 need an area (`Cần một vùng — thêm bán kính`) of at most 5,000 km²;
    - F2 and F4 accept any region;
    - F3 accepts any region;
    - E5 is also off when the layer has fewer than two versions, which shows in its form, not in the menu.
- [ ] **The registry.**
  - Trong vùng: Chọn trong vùng, Thống kê theo đơn vị hành chính, Mật độ, Gắn thuộc tính, Thay đổi giữa hai phiên bản.
  - Khoảng cách: Gần nhất, Cơ sở gần nhất, Vùng đệm nhiều vòng, Khoảng cách.
  - The palette lists them automatically (A1).
- [ ] **`LayerPicker.view`.** One shadcn `Select` (single) or a checkbox list (multiple), grouped:
  - *Lớp chính thức*: the 8 layers;
  - *Bản của tôi*: vector layers from the user's own maps and those shared with them, as `<map title> › <layer title>`. Rasters are listed but disabled with `Lớp raster — dùng Thống kê raster`.
  - It is loaded by `layerOptions.ts` from `listMaps` + `getMap`, cached for the session, and refreshed when Bản của tôi changes.
  - Signed out, the personal group is absent.
- [ ] Tests: the grouping, a disabled raster, signed-out behaviour, and the picker's value as a `LayerRef`.
- [ ] Commit: `feat(web): bảy công cụ mới trong menu; chọn lớp chính thức hoặc lớp của tôi`

### Task 10: The forms

Each tool's parameter form, in `AnalysisParams.view` (split into one small view per tool if the file passes about 250 lines):

| Tool | Form |
|---|---|
| E2 | layer; level (Tỉnh / Xã); measure, offering only what the layer's geometry allows; field for sum/mean |
| E3 | layer; cells (Lục giác / Ô vuông / Xã); size (1, 2, 5, 10 km; disabled for Xã); measure |
| E4 | layer; the column checkboxes |
| E5 | layer (official only); two version selects from `GET /api/layers/:key/versions`, defaulting to the active one and the one before; each option shows its label and date |
| F2 | target (Điểm sơ tán, or a layer); k |
| F3 | distances, as a text field `1, 3, 5` parsed and validated as you type, with the error under it; layers |
| F4 | the region is the "from"; "to" is *Chọn trên bản đồ*, which arms one map click: a feature of an official or personal layer under the cursor if any, otherwise the point. The pick shows as a chip with ✕ |

- [ ] Every input has a label, a number field keeps its bounds, and Chạy is disabled until the form is valid.
- [ ] Tests per form: defaults, validation messages, and the request body each one builds (`buildInput`).
- [ ] Commit: `feat(web): biểu mẫu tham số cho bảy công cụ mới`

### Task 11: Saving a result to Bản của tôi

- [ ] **API.** `POST /api/workspace/maps/from-features`, signed in. Body:
  - `{ title: string; mapId?: string; expectedRevision?: number; features: GeoJSON Feature[] }`;
  - with `mapId`, the map must be the caller's own and the revision must match (409 `MAP_CHANGED`);
  - without one, a new map is created, titled with `title`.

  Features are grouped by kind (point, line, polygon); each group becomes one free layer, `title · Điểm|Đường|Vùng`. Fields are inferred from the properties: numbers become `number`, everything else `text`, with at most 30 fields. Every geometry goes through the same validation as a drawn feature. At most 2,000 features, otherwise 400. One transaction; the answer is `{ mapId, layerIds, revision }`.
- [ ] **Web.**
  - A result with geometries and a signed-in user shows *Lưu vào Bản của tôi* in the result header.
  - A small dialog offers *Bản đồ mới* (default, titled `<tool> — <vùng>`) or one of the user's maps.
  - On success: the toast `Đã lưu {n} đối tượng vào "{map}"`, with *Mở*, which shows the map in Bản của tôi.
  - The saved features are the result's `highlight` and `result` geometries with their label, tone and table row as properties. The `input` region is saved only for rings and density.
- [ ] Tests:
  - **Review Focus 5:** someone else's map gives 404; a stale revision gives 409; mixed geometry kinds make three layers; more than 2,000 features gives 400; an invalid geometry gives 400 and nothing is written;
  - web: the dialog, the success toast, and the payload built from a fixture result.
- [ ] Commit: `feat: lưu kết quả phân tích vào Bản của tôi`

### Task 12: Rendering tables, bars, legends and tones

- [ ] `AnalysisResultCardView` renders, under the summary:
  - `chart` through `ChartFrame` as horizontal bars (`ResultBars.view`), one hue, sorted, with its Bảng tab;
  - `table` through `DataTable` (`ResultTable.view`): numeric columns right-aligned in `font-num`, units in the header, rows that fly to their feature when they carry one;
  - `legend` as five swatches with ranges (`ResultLegend.view`).
- [ ] The map draws a geometry with a `tone` in the sequential palette of the dataviz skill (`references/palette.md`, validated). The fill is at 0.55 opacity with a 1 px outline in the same hue; tone 0 is the lightest. Geometries without a tone keep today's styles.
- [ ] Xuất CSV uses `table` when present (header from the labels, with units), otherwise today's summary and rows.
- [ ] Tests: each view with fixtures; CSV from a table; the map style function per tone.
- [ ] Commit: `feat(web): kết quả phân tích dạng bảng, biểu đồ cột, chú giải và tô màu theo lớp`

### Task 13: Personal rows and *Dùng làm vùng*

- [ ] Result rows from a personal layer fly to their feature, and *Dùng làm vùng* sets a drawn ROI from the row's geometry, so no personal id leaves the browser in an ROI.
- [ ] Rows from an official layer keep today's `feature` ROI.
- [ ] Tests for both.
- [ ] Commit: `feat(web): dòng kết quả từ lớp cá nhân — bay tới và dùng làm vùng`

### Task 14: Wiring in the Tailwind sources and a pass at 768

- [ ] Add the new views to `@source`.
- [ ] Check every new form and result at 768 in the drawer. Nothing scrolls sideways; tables scroll inside their frame.
- [ ] Commit any fixes: `fix(web): …`.

### Task 15: `verify:analysis`, extended

Signed out unless noted, at the three widths, with a drawn box over a part of Lâm Đồng with dams. New checks:

- [ ] **11.** E2 by xã on Đập & hồ chứa: the table has rows, the bars and their Bảng tab, and units shaded on the map. The total equals Chọn trong vùng's count.
- [ ] **12.** E3 hexagons, 5 km: a legend with five classes and toned cells. A 1 km grid on a large region shows the limit message, not a timeout.
- [ ] **13.** E4 with every column: the table has the columns, and Xuất CSV carries them.
- [ ] **14.** E5 on a layer with two versions: the table or the explicit empty state.
- [ ] **15.** F2 Điểm sơ tán: rows with distance and bearing, and lines on the map.
- [ ] **16.** F3 `1, 3, 5` on dams: three rings drawn and three table rows.
- [ ] **17.** F4: pick a point on the map, and a distance shows with a line.
- [ ] **18.** Signed in (`VERIFY_EMAIL` / `VERIFY_PASSWORD`; else SKIPPED): a personal free layer appears in the picker; Chọn trong vùng on it runs; *Lưu vào Bản của tôi* from F3 creates a map with a polygon layer, then the script deletes it.

Also:
- [ ] The README entry.
- [ ] Commit: `test(web): verify:analysis — công cụ của A2`

### Task 16: Wrap up

- [ ] Run every check in Global Constraints, once each.
- [ ] Write the hand-off `docs/superpowers/handoff/<date>-a2-vector-tools.md`: results, the screenshots folder, deviations, deferred items (C3's flooded flag on shelters, E4's slope/depth/catchment columns, the jobs path for long runs, which A3 builds).
- [ ] README progress line.
