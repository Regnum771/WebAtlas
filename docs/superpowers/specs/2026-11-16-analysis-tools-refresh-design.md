# Map analysis tools: brought up to date

**Status:** draft for the user's review, 2026-11-16.
**Builds on:**
- `2026-09-30-roi-analysis-toolbar-design.md`: the region (ROI) and the four tools;
- `2026-11-11-platform-reskin-design.md`: K3 and K4, the map shell and the dock;
- `2026-10-19-map-upload-edit-rbac-design.md`: personal maps, P3;
- `2026-11-10-catalogue-live-forecast-design.md`: catalogue to map (S1) and copying into Bản của tôi;
- `2026-10-15-flood-scenario-demo-design.md`: the scenario, its frames and its impacts.

## Why

The analysis tools are Chọn trong vùng, Gần nhất, Thống kê độ cao and Trắc diện độ cao, with Vùng đệm reached through the region's radius. They were built in September, against the 8 official layers and the old look. Since then:
- the map has a new shell and dock (K3, K4);
- users have personal maps with drawn, imported and raster layers (P3);
- the GeoNode catalogue can be added to the map and copied into Bản của tôi (S1);
- a flood scenario plays on the time row.

None of these reach the tools.

The user asked for three things (2026-11-16):
1. Check and fix the tools after the reskin.
2. Let them analyse the newer data, vector **and raster**. For rasters this includes "mật độ X trong khu vực được chọn", as the satellite extraction products will need.
3. Add four tools:
   - flood impact in the region;
   - totals per administrative unit;
   - length and area totals;
   - distance between two features.

## What a browser run found (2026-11-16, `main` `ee3b85b`)

Signed out, worktree build, 1440 and 768 px. Script: the session scratchpad's `an/shoot.mjs`; it becomes `verify:analysis` (A1).

| # | Finding | Where |
|---|---|---|
| F1 | All four tools run and give correct results at 1440: 5 dams in a 2,845 km² box; the 5 nearest with lines and distances; DEM statistics from 476 to 1,968 m; a 23.7 km profile with its chart and table. | — |
| F2 | The Vùng phân tích menu, the parameter form, the result card and the region chip/candidates are still styled by the legacy `main.css` (`btn sm`, `analysis-*`, `roi-*`, `tool-*`). The form uses native checkboxes, a select and number inputs. They are the last map-screen parts outside the K2 primitives. | `features/analysis/ui`, `features/roi/ui` |
| F3 | At 768 px, Mục lục and the tools menu together cover almost the whole map. A drawing click lands on the panel, not the map. | `MapScreen`, the shell |
| F4 | Each result row's action is a bare "Dùng". It means "use this feature as the region". | `AnalysisResultCard.view` |
| F5 | No browser script exercises the tools; `verify:map-shell` only opens and closes the dock. | `apps/web/scripts` |
| F6 | Not analysis, found on the way: GeoServer answers 400 for zoom 7 tiles of all four basemap caches (`basemap`, `basemap_roads`, `bm_water`, `bm_railways`, gridset EPSG:900913). The LAN demo has the same errors. At 768, the scale slider's "cấp tỉnh" overlaps the coordinates in the status bar. | GeoServer GWC; K3 status bar |

## Decisions

| # | Decision | Source |
|---|---|---|
| A-1 | All of 1–3 above are in scope. | user, 2026-11-16 |
| A-2 | The tools analyse personal **vector and raster** layers. | user, 2026-11-16 |
| A-3 | Raster statistics include class shares: the area and percentage of the region per class or above a threshold ("mật độ"). | user, 2026-11-16 |
| A-4 | **Catalogue data is analysed through Bản của tôi.** The catalogue reaches the map as WMS images only; S1's *Sao chép vào Bản của tôi* turns a vector or a single raster into a personal layer, and that layer is what the tools read. There is no second path that queries GeoNode directly. | proposed |
| A-5 | **The flood scenario is an analysis source** at the time row's current hour. It is not copied into Bản của tôi. | proposed |
| A-6 | The tools keep one region (the ROI) and the dock's Phân tích tab. No new panel. | proposed |
| A-7 | Order: A1 first (no open questions), then A2, A3 and A4. A3 and A4 do not depend on A2's raster part. | proposed |

## Sub-projects

### A1: reskin and verification

- Move the menu, form, result card, chip and candidates onto the K2 primitives and Tailwind tokens:
  - `Button` for every tool button;
  - shadcn `Checkbox`, `Select` and a number field for the parameters;
  - `DataTable` for result rows.

  Then delete their rules from `main.css` (F2).
- Rename the row action to *Dùng làm vùng*, keeping a short label at narrow widths (F4).
- While a region is being drawn below 1100 px, fold the contents panel as the dock already does, and restore it afterwards (F3).
- `verify:analysis`, at 768, 1100 and 1440:
  - draw a box, a line and a point;
  - run every tool;
  - check that the result shows in the dock, Xuất CSV downloads, *Dùng làm vùng* sets the region, and the status bar stays clickable (F5).
- F6 is logged in the hand-off for its owners, not fixed here.

### A2: personal layers as inputs

**The input.** A tool's "layer" choice lists:
- the 8 official layers, as today;
- then a *Bản của tôi* group with the user's vector layers: free layers and edit copies, from their own maps and maps shared with them.

The API takes a layer reference `{ kind: 'official', layerKey } | { kind: 'personal', mapId, layerId }`.
- Access is the map's: the owner or a recipient. Anyone else gets the map's 404.
- An edit copy is read as its resolved draft state, with the same SQL as its map view.

**Vector tools.** Chọn trong vùng, Gần nhất and the A4 tools accept personal vector layers. Free-layer attributes come from the layer's field list, so result rows show the layer's own columns.

**Raster tool: Thống kê raster.** It takes a single-band personal raster, which includes catalogue rasters copied into Bản của tôi.
- **Continuous values:** minimum, maximum, mean, standard deviation, a histogram, and the valid-pixel count against the total.
- **Mật độ (class shares):** one of two modes.
  - *Theo lớp*: the raster's classes come from its style when the style is classed, otherwise from its distinct values, up to 50. The result is area and % of the region per class.
  - *Theo ngưỡng*: the area and % of the region at or above (or below) a value the user gives, for example depth ≥ 0.3 m or salinity ≥ 4‰.
- The result shows in the dock as a KPI row, a bar chart and a table, with Xuất CSV.
- **The same tool reads the flood scenario frame and the DEM.** Thống kê độ cao becomes this tool on the DEM, and keeps its name in the menu.

**Where raster statistics run.** Personal rasters are COG files that the GDAL worker made, not PostGIS rasters. Two options, to be decided in A2's plan after a spike:
- a worker job (Python with rasterio, reading only the COG windows the region covers) through the existing jobs table, with the dock showing progress;
- or registering each COG as an out-of-database PostGIS raster, and running `ST_SummaryStats` / `ST_ValueCount` as the DEM statistics do. This needs the database container to see the file store.

The extraction products (flood, salinity, drought) will be loaded as rasters. When they arrive, they use this tool without new code.

### A3: flood impact in the region

**Kịch bản lũ trong vùng.** Available while a scenario is chosen. It runs at the time row's current hour and reruns when the hour changes while its result is open. Inside the region:
- flooded area by depth band (the five violet bands) and maximum depth;
- km of main roads cut (depth ≥ 0.3 m), by road class;
- xã/phường with flooded area, with the people estimate the scenario already computes, as a table;
- official features in water: dams, stations, and the user's chosen layers, each with its depth.

It reuses the scenario repository's impact queries, clipped to the region. The dock's scenario-wide KPI row is unchanged.

### A4: three new vector tools and length/area totals

**Thống kê theo đơn vị hành chính.**
- Inputs: a layer (official or personal vector); the level (tỉnh or xã); the measure, which is count, plus total length for lines or total area for polygons.
- Output: one row per unit the region touches, with the share inside the region, as a table and a bar chart (dataviz rules: one hue, sorted).
- Features are clipped to the region, and a feature that crosses a boundary is split by it, so lengths and areas add up.

**Length and area totals in Chọn trong vùng.**
- Lines: total length inside the region.
- Polygons: total area inside the region, and their share of the region's area.

These are clipped values, shown per layer next to the count.

**Khoảng cách.**
- Pick two things: a feature from the map, a result row, or a point.
- Output: the geodesic distance, and for a line or a polygon the nearest points on it.
- The two picks and the distance line are drawn on the map.

This uses the API's existing distance query (the Trợ lý's `distance_between`), extended to points and personal features. It is the one tool that does not need a region, so it gets its own entry in the menu: *Đo khoảng cách giữa hai đối tượng*.

## Shared rules

- Every result keeps today's shape: title, region, KPI row, table, optional chart, Xuất CSV, sources.
- Every chart has a table view and passes the dataviz palette validator, as in K4.
- Limits:
  - region area: 5,000 km², the DEM ceiling, applied to raster statistics too;
  - per-unit rows: at most 500;
  - vector features read per run: at most 20,000;
  - beyond any limit, a 400 with a Vietnamese message that names the limit.
- Every op runs on the analysis pool with its statement timeout. A raster job, if it uses the worker, is cancelled when the user clears the result.
- The Trợ lý is not changed in this track. Its tools are listed for alignment in a later pass.

## Testing

- **API:**
  - each new op on a small fixture: units split by a region, clipped lengths and areas, class shares that add to 100%, the threshold mode, a scenario hour with known flooded cells, distance from a point to a polygon;
  - access: someone else's personal layer gives 404;
  - the limits.
- **Web:** presenters and views with fixtures, as for the existing tools.
- **Browser:** `verify:analysis` grows with each sub-project: personal layers in A2, the scenario in A3, the new tools in A4.
- `npm run build:web` before any claim of completion.

## Out of scope

- Querying GeoNode or GeoServer directly for analysis (A-4).
- Multi-band rasters, and time series of rasters other than the flood scenario frames.
- The satellite extraction pipeline itself.
- Changing the Trợ lý's tools.
- Upstream and downstream along rivers: the river data has no topology (handover §6.6).
- F6's basemap and status bar issues, which are logged only.

## Assumptions awaiting confirmation

1. Shared maps' layers can be analysed by their recipients.
2. Class labels for *Theo lớp* come from the raster's own style. A raster without a classed style shows raw values as classes.
3. The people estimate in A3 uses the scenario's existing method; there is no new population data.
4. Khoảng cách is straight-line (geodesic) distance, not along roads or rivers.
