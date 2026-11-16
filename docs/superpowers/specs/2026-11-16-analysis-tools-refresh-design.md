# Map analysis tools: brought up to date and extended

**Status:** draft for the user's review, 2026-11-16.
**Builds on:**
- `2026-09-30-roi-analysis-toolbar-design.md`: the region (ROI) and the four tools;
- `2026-11-11-platform-reskin-design.md`: K3 and K4, the map shell and the dock;
- `2026-10-19-map-upload-edit-rbac-design.md`: personal maps, P3;
- `2026-11-10-catalogue-live-forecast-design.md`: catalogue to map (S1), copying into Bản của tôi, and S3 rainfall;
- `2026-10-15-flood-scenario-demo-design.md`: the scenario, its hourly frames, its impacts and shelters;
- `2026-07-28-hydrosheds-hydrology-data-design.md`: HydroRIVERS and the river-to-river links.

## Why

The analysis tools are Chọn trong vùng, Gần nhất, Thống kê độ cao and Trắc diện độ cao, with Vùng đệm reached through the region's radius. They were built in September, against the 8 official layers and the old look. Since then:
- the map has a new shell and dock;
- users have personal maps with vector and raster layers;
- the catalogue can be copied into Bản của tôi;
- a flood scenario plays on the time row.

None of these reach the tools.

The user asked for (2026-11-16):
1. a check of the tools after the reskin, and fixes;
2. analysis of the newer data, vector and raster, including "mật độ X trong khu vực được chọn" for rasters, as the satellite extraction products will need;
3. "more in-depth map analysis", informed by what other atlases and GIS platforms offer.

A survey of those platforms (below) gave two groups of tools. The user put both into this design.

## What a browser run found (2026-11-16, `main` `ee3b85b`)

Signed out, worktree build, 1440 and 768 px. Script: the session scratchpad's `an/shoot.mjs`; it becomes `verify:analysis` (A1).

| # | Finding | Where |
|---|---|---|
| F1 | All four tools run and give correct results at 1440: 5 dams in a 2,845 km² box; the 5 nearest with lines and distances; DEM statistics from 476 to 1,968 m; a 23.7 km profile with its chart and table. | — |
| F2 | The Vùng phân tích menu, the parameter form, the result card and the region chip/candidates are still styled by the legacy `main.css` (`btn sm`, `analysis-*`, `roi-*`, `tool-*`). The form uses native checkboxes, a select and number inputs. | `features/analysis/ui`, `features/roi/ui` |
| F3 | At 768 px, Mục lục and the tools menu together cover almost the whole map. A drawing click lands on the panel. | `MapScreen`, the shell |
| F4 | Each result row's action is a bare "Dùng". It means "use this feature as the region". | `AnalysisResultCard.view` |
| F5 | No browser script exercises the tools. | `apps/web/scripts` |
| F6 | Not analysis, logged only: GeoServer answers 400 for zoom 7 tiles of all four basemap caches (the LAN demo too). At 768, the scale slider's "cấp tỉnh" overlaps the coordinates in the status bar. | GWC; K3 status bar |

## What other platforms offer, and what WebATLAS takes

Surveyed on 2026-11-16:
- ArcGIS Online, both its analysis and raster analysis tools;
- QGIS Processing: SAGA, GRASS and Whitebox hydrology;
- InaSAFE;
- Copernicus GloFAS (Rapid Impact Assessment, Global Flood Monitoring) and the Global Drought Observatory;
- Digital Earth Australia: the Wetlands Insight Tool and Waterbodies;
- the JRC Global Surface Water explorer;
- IRI drought tools, WRI Aqueduct, MapStore, kepler.gl, and the MRC data portal.

What is already in the database decides much of the cost:
- the river-to-river links from HydroRIVERS (`water.rivers.flows_into_external_id`);
- FABDEM (`basemap.dem_region`);
- land use, roads and places (`basemap.landuse_region`, `roads_region`, `places_region`);
- the scenario's hourly results, xã, roads, stations and shelters (`scenario.*`);
- the administrative units.

**Group 1, taken:**

| Tool | Seen in | Here |
|---|---|---|
| Upstream / downstream | ArcGIS Trace Downstream, HydroATLAS | B1 |
| Watershed from a point | ArcGIS Watershed, QGIS Upslope Area, r.watershed | B2 |
| Impact assessment, hazard × exposure | InaSAFE, GloFAS Rapid Impact, UN-SPIDER | C1 |
| When the water arrives | GloFAS lead times, MRC flood forecast | C2 |
| Time series for the region | DEA WIT, Earth Engine charts, IRI | D1 |
| Density on a grid, hexagons or units | ArcGIS Aggregate Points / Summarize Within, kepler.gl hexbin | E3 |

**Group 2, taken:**
- nearest shelter or facility: C3;
- rings at several distances (ArcGIS Multiple Ring Buffer): E4;
- attach attributes (ArcGIS Join / Enrich): E5;
- changes between two versions in the region (our own versioning): D2;
- slope and aspect: G3.

**Group 3, not taken now:**
- isochrones, which need a routing service (MapStore uses GraphHopper);
- SPI and drought indices, which need a long rainfall record;
- reservoir area over time, which waits for the satellite extraction;
- hot spots, since layers are too sparse;
- viewshed.

## Decisions

| # | Decision | Source |
|---|---|---|
| A-1 | The fixes after the reskin, newer data, and groups 1 and 2 are in scope. | user, 2026-11-16 |
| A-2 | The tools analyse personal **vector and raster** layers. | user, 2026-11-16 |
| A-3 | Raster statistics include class shares ("mật độ"): area and % of the region per class, or at/above a threshold. | user, 2026-11-16 |
| A-4 | **Catalogue data is analysed through Bản của tôi.** S1's copy turns a catalogue vector or single raster into a personal layer. There is no path that queries GeoNode directly. | proposed |
| A-5 | **The flood scenario is an analysis source** at the time row's current hour, or over the whole scenario. It is not copied. | proposed |
| A-6 | One region (the ROI) and the dock's Phân tích tab. Tools that need something other than a region (two picks, a river) say so in their form. | proposed |
| A-7 | **Results that are geometry can be saved to Bản của tôi** as a free layer, signed in only. This covers watersheds, downstream chains, rings, density cells, impact features and enriched features. | proposed |
| A-8 | Straight-line (geodesic) distances throughout; distance along roads waits for a routing service (group 3). | proposed |

## The tool menu

About twenty tools no longer fit one list. Vùng phân tích becomes a grouped menu, and every tool is also reachable by name from the command palette (cmdk, K3). Groups and their tools:

| Group | Tools |
|---|---|
| **Trong vùng** | Chọn trong vùng (with length/area totals) · Thống kê theo đơn vị hành chính · Mật độ · Gắn thuộc tính · Thay đổi giữa hai phiên bản |
| **Khoảng cách** | Gần nhất · Cơ sở gần nhất · Vùng đệm nhiều vòng · Khoảng cách giữa hai đối tượng |
| **Địa hình và dòng chảy** | Thống kê độ cao · Độ dốc và hướng dốc · Trắc diện độ cao · Lưu vực tại điểm · Thượng lưu và hạ lưu |
| **Raster** | Thống kê raster (values and mật độ) |
| **Thiên tai** | Đánh giá tác động · Thời điểm ngập |
| **Theo thời gian** | Chuỗi thời gian trong vùng |

A tool that cannot run on the current region stays listed. It is disabled with the reason, as today (`toolAvailability`).

## Tools

Grouped as in the menu. Every tool follows the shared rules at the end.

### Trong vùng

**E1. Chọn trong vùng, extended.** For each chosen layer, besides the count, it reports clipped totals:
- lines: the total length inside the region;
- polygons: the total area inside the region, and its share of the region.

**E2. Thống kê theo đơn vị hành chính.**
- Inputs: a layer (official or personal vector); the level (tỉnh or xã); the measure. The measure is a count; for lines or polygons, the clipped length or area; or the sum or mean of a numeric attribute (for example MW for dams).
- Output: one row per unit the region touches, with that unit's share inside the region, as a table and a sorted single-hue bar chart.
- Features crossing a boundary are split by it, so the units add up to the region total.

**E3. Mật độ.** Density of a vector layer.
- Inputs:
  - the cells: hexagons (default), squares, or xã;
  - the cell size, offered by region size (1, 2, 5 or 10 km);
  - the measure: features per km², length per km² (lines), area share (polygons), or attribute sum per km².
- Output:
  - a choropleth of the cells over the map, in a sequential palette that passes the dataviz validator, with a legend;
  - the top cells as a table;
  - saving to Bản của tôi.

For rasters, mật độ is Thống kê raster's class share (G1).

**E4. Gắn thuộc tính.** Enrich the features of a layer inside the region with:
- tỉnh and xã;
- elevation and slope at the feature;
- the nearest river and its distance;
- the flood-zone class;
- the scenario's maximum depth, when a scenario is chosen;
- the catchment's upstream area, once B2 exists.

The user ticks which columns to add. The output is a table with Xuất CSV and saving to Bản của tôi as a new layer that carries the columns. At most 5,000 features.

**E5. Thay đổi giữa hai phiên bản.** For one official layer, between two versions (default: the active one and the one before):
- the features added, changed and deleted inside the region;
- for each change, the attributes that changed, and a flag when the geometry moved;
- clicking a row flies to the feature.

It is built on `packages/versioning`'s `changedFeatures`. P10's swipe is the visual counterpart; this is the list.

### Khoảng cách

**F1. Gần nhất.** Unchanged, plus personal layers as the target (G2).

**F2. Cơ sở gần nhất.** From the region's centroid or a point:
- the nearest shelters (`scenario.shelter`) or features of a chosen layer;
- for each: distance, bearing, capacity where the data has it, and whether it is flooded at the current hour when a scenario is chosen.

Inside C1's result, the same lookup runs per affected xã.

**F3. Vùng đệm nhiều vòng.** From the region (point, line or area):
- 2–5 ring distances, at most 50 km;
- per ring, the counts of the chosen layers, plus clipped length and area;
- the rings are drawn on the map and can be saved.

**F4. Khoảng cách giữa hai đối tượng.**
- Pick two things: a map feature, a result row or a point.
- Output: the geodesic distance, the nearest points when a pick is a line or a polygon, and the line drawn on the map.
- It builds on the API's existing distance query (the Trợ lý's `distance_between`), extended to points and personal features.

### Địa hình và dòng chảy

**G3. Độ dốc và hướng dốc.**
- **The data.** A slope raster and an aspect raster derived once from `basemap.dem_region` and stored next to it, as a new data-build stage.
- **The output.** Thống kê raster (G1) on those rasters:
  - slope: mean and maximum, and the area per slope class, using the Vietnamese land-evaluation classes 0–3°, 3–8°, 8–15°, 15–20°, 20–25° and >25°;
  - aspect: the share per eight compass directions.

**Thống kê độ cao** becomes G1 on the DEM. It keeps its name and its current output.

**B2. Lưu vực tại điểm.** Click a point on or near a river, or use a dam or station as the point. The point is snapped to the strongest flow line within 500 m, and the snap is shown. Output:
- the catchment polygon, its area and its perimeter;
- the rivers, dams, lakes and stations inside it;
- the xã it covers;
- mean and maximum elevation.

*Dùng làm vùng* turns the catchment into the region for any other tool, for example rainfall over the catchment (D1).

**The data.** A flow-direction grid and a flow-accumulation grid for the working region, made once by a data-build stage. Two sources, to be chosen by a spike in B's plan:
- HydroSHEDS' conditioned 3″ (~90 m) flow direction, the same family as the rivers;
- or a D8 grid derived from FABDEM (30 m) with sinks filled.

Delineation runs per request, either in the worker (pysheds or whitebox, reading the grid's windows) or in PostGIS if the grid is stored there.

**B1. Thượng lưu và hạ lưu.** Pick a river, a dam, a lake outlet, a station or a point (snapped to the nearest river within 1 km).
- **Downstream:** the chain of rivers from that point to the sea or the region's edge, following `flows_into_external_id`. Only the part of the first river below the point is included.
- **Upstream:** the tree of rivers that flow into it, with an optional depth limit.
- **Output:**
  - the chain or tree drawn on the map;
  - its total length;
  - the dams, lakes and stations within 500 m of it, in flow order with the distance along the chain;
  - the xã it crosses.

  Saving to Bản của tôi is offered.
- **To check in the plan:** that HydroRIVERS geometry runs downstream (cutting the first river at the point depends on it), and how the 53 links that leave the clip are shown.

### Raster

**G1. Thống kê raster.** It takes:
- a single-band personal raster, which includes catalogue rasters copied into Bản của tôi;
- the DEM and its derivatives;
- the scenario's depth at an hour or its maximum.

It offers:
- **Continuous values:** minimum, maximum, mean, standard deviation, a histogram, and the valid-pixel count against the total.
- **Mật độ (class shares):**
  - *Theo lớp*: classes from the raster's style when it is classed, otherwise its distinct values (up to 50). The result is the area and % of the region per class.
  - *Theo ngưỡng*: the area and % of the region at or above (or below) a value, for example depth ≥ 0.3 m or salinity ≥ 4‰.
- **Display:** a KPI row, a bar chart, a table, and Xuất CSV.

**Where it runs.** Personal rasters are COG files made by the GDAL worker, not PostGIS rasters. G's plan chooses, after a spike, between:
- a worker job that reads only the COG windows the region covers;
- registering each COG as an out-of-database PostGIS raster and using `ST_SummaryStats` / `ST_ValueCount`, as the DEM statistics do.

The satellite products (flood, salinity, drought) will use this tool unchanged when they arrive.

**G2. Personal layers as inputs.** Every tool's layer choice lists:
- the 8 official layers;
- then a *Bản của tôi* group: the user's vector layers (free layers and edit copies) and raster layers, from their own maps and maps shared with them.

The API takes the reference `{ kind: 'official', layerKey } | { kind: 'personal', mapId, layerId }`.
- Access is the map's; anyone else gets the map's 404.
- Edit copies are read as their resolved draft state.
- Free-layer attributes come from the layer's field list.

### Thiên tai

**C1. Đánh giá tác động.** InaSAFE's question: *"Nếu xảy ra [hiểm hoạ], có bao nhiêu [đối tượng] bị ảnh hưởng, ở mức nào, tại đâu?"*

- **Hazard**, one of:
  - the flood scenario at the current hour or its maximum, banded by depth (the five violet bands);
  - `flood_zones` by `risk_level`;
  - a personal raster, banded by its classes or thresholds (through G1);
  - a personal polygon layer, banded by a chosen class field.

  Hazard layers that are points (`drought_points`, `saltwater_intrusion`) are not hazards here until they come as areas or rasters.
- **Exposure**, ticked by the user:
  - population;
  - roads (km by class);
  - land use (ha by class: farmland, residential);
  - settlements (`places_region`);
  - shelters;
  - dams, stations and lakes;
  - xã;
  - any personal vector layer.
- **Output:**
  - a matrix of hazard band × exposure;
  - a table per xã with the same columns;
  - the exposed features drawn coloured by their hazard band (InaSAFE's impact layer), which can be saved to Bản của tôi;
  - Xuất CSV;
  - a short sentence summary at the top, for example `Kịch bản lũ 10 năm, giờ 36: 12 xã, ~8.400 người, 46 km đường chính và 3 điểm sơ tán trong vùng ngập ≥ 0,3 m.`
- **Population data is new.** The scenario's people estimate covers only its own xã. A gridded population layer for Vietnam (GHS-POP 2020 or WorldPop, about 100 m, open licences) is loaded once as a data-build stage and read through G1. Until it is loaded, the population column shows the scenario's own estimate when the hazard is the scenario, and is hidden otherwise.
- **This replaces the earlier "flood impact in region".** The dock's scenario-wide KPI row is unchanged.

**C2. Thời điểm ngập.** From the scenario's hourly frames, for each xã, main road, shelter, dam and station in the region:
- the first hour its depth reaches the threshold (default 0.3 m, adjustable);
- the hour and depth of its peak;
- how many hours it stays above the threshold.

The output is a table sorted by arrival. Clicking a row moves the time row to that hour and flies to the feature. A Gantt-style chart of the flooded periods per xã has a table view. The tool is available while a scenario is chosen.

**C3. Cơ sở gần nhất** (F2) is linked from C1: *Điểm sơ tán gần nhất cho các xã bị ảnh hưởng*.

### Theo thời gian

**D1. Chuỗi thời gian trong vùng.** One chart, with a table view, of the region through time. The sources the user can tick:
- the scenario: flooded area and mean depth per hour;
- rainfall over the region, mean and total per step, once S3's rain grid exists (until then the box is disabled with `Chờ dữ liệu mưa (S3)`);
- water levels at the stations inside the region (`scenario.flood_station` / series);
- any S1 time layer with numeric values.

Clicking the chart moves the time row. Xuất CSV.

**D2. Thay đổi giữa hai phiên bản** is E5.

## Shared rules

- **Result shape.** Every result keeps today's shape: title, region, KPI row, table, optional chart, map overlay, Xuất CSV, sources. A one-sentence Vietnamese summary leads every result that answers a "how many" question.
- **Charts.** Every chart has a table view and passes the dataviz palette validator, as in K4.
- **Save to Bản của tôi** (A-7) creates a free layer through the P3 API in the user's chosen or a new map, named after the tool and region.
- **Limits:**
  - region area: 5,000 km² for raster reads;
  - per-unit and per-cell rows: 2,000;
  - features read per run: 20,000;
  - enrich: 5,000 features;
  - rings: 5;
  - ring distance: 50 km.

  Beyond any limit, the API returns 400 with a Vietnamese message that names the limit.
- **Long runs.** An op that may exceed the analysis pool's statement timeout runs as a job on the existing jobs table: watershed, impact with population, enrich and personal-raster statistics. The dock shows its progress and a *Huỷ*; clearing the result cancels it.
- **Access.** Personal inputs follow map access (404 for others). Official data is public, as today.
- **Out of scope:** the Trợ lý's tools. A later pass aligns them with this list.

## Sub-projects and order

| # | Sub-project | Contains | Needs |
|---|---|---|---|
| A1 | Reskin, grouped menu, verification | F2–F5 fixes, the grouped menu and command-palette entries, `verify:analysis` at 768/1100/1440 | — |
| A2 | Vector summaries and distances | E1–E5, F1–F4, saving to Bản của tôi, personal vector inputs (G2, vector half) | A1 |
| A3 | Rasters | G1 (engine spike first), G2 raster half, G3 with its slope/aspect build stage; Thống kê độ cao moved onto G1 | A1 |
| A4 | Hazards | C1 (with the population build stage), C2, C3 | A2 (exposure counts), A3 (raster hazards, population) |
| A5 | Rivers and catchments | B1, then B2 (flow-direction spike and build stage first) | A2 |
| A6 | Time | D1 (rainfall part waits for S3) | A4 |

Why this order:
- A1 makes every later tool land in the new look, and checks them all.
- A2 needs no new data and covers the most everyday questions.
- A3 and A5's B2 each start with a spike, because their engine and data choices change the plans.
- A4 needs both A2's exposure counts and A3's raster engine.

A2 and A3 can run in parallel.

## Testing

- **API**, on small fixtures:
  - units split by a region, with clipped lengths and areas that add up;
  - hexagon density sums equal to the region total;
  - ring counts;
  - enrich columns;
  - version changes inside and outside the region;
  - downstream chains through a known `flows_into` path and a cut first river;
  - a watershed on a synthetic flow grid;
  - class shares that add to 100%, and the threshold mode;
  - an impact matrix on a hand-made hazard and exposure;
  - arrival hours on a fixture scenario;
  - access (404 for someone else's personal layer);
  - every limit.
- **Web:** presenters and views with fixtures, as for the existing tools.
- **Browser:** `verify:analysis` grows with each sub-project and runs every tool at 768, 1100 and 1440.
- `npm run build:web` before any claim of completion.

## Out of scope

- Group 3: isochrones, SPI/drought indices, reservoir area over time, hot spots, viewshed.
- Querying GeoNode or GeoServer directly for analysis (A-4).
- Multi-band rasters, and time series of rasters other than the scenario's frames and S1/S3 time layers.
- The satellite extraction pipeline itself.
- Distance along roads or rivers (A-8). B1's distance along the chain is the one exception.
- Changing the Trợ lý's tools.
- F6's basemap and status bar issues, which are logged only.

## Assumptions awaiting confirmation

1. Shared maps' layers can be analysed by their recipients.
2. Class labels for *Theo lớp* come from the raster's own style; a raster without a classed style shows raw values as classes.
3. Population comes from an open gridded dataset (GHS-POP 2020 or WorldPop) loaded once. Its year and source are shown on every result that uses it.
4. Slope classes follow the Vietnamese land-evaluation grading: 0–3, 3–8, 8–15, 15–20, 20–25 and >25°.
5. Watershed and downstream snapping distances: 500 m and 1 km.
6. A shelter's capacity is shown only where `scenario.shelter` has it.
