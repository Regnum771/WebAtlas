# A1 hand-off: analysis tools reskin, grouped menu, browser verification (2026-11-16)

**Branch:** `feat/analysis-refresh`, in the `.superpowers/wt-analysis` worktree, off `main` `ee3b85b`.
**Design:** `docs/superpowers/specs/2026-11-16-analysis-tools-refresh-design.md`
**Plan:** `docs/superpowers/plans/2026-11-16-a1-analysis-reskin-menu-verify.md`

One commit per task:

| Commit | Task |
|---|---|
| `83e4c1b` | Task 1 |
| `897635f` | Task 2 |
| `0d2e7ed` | Task 3 |
| `cd4613b` | Task 4 |
| `fb425c5` | Task 5 |
| `68ff989` | Task 6 |
| `b9d2a06` | Task 7 |

## What changed

- **`ToolSection` / `ToolActions` / `TOOL_HEADING_CLASS`** (`shared/ui/ToolSection.tsx`) replace `.tool-section`, `.tool-heading`, `.tool-buttons` and `.measure-value`.
  - Users: Vẽ vùng, Đo, Nền bản đồ, Thêm dữ liệu (and its WMS form), the catalogue picker and Lớp từ Danh mục.
  - A titled ToolSection is a labelled `group`, not a `section`, so a menu adds no landmarks.
- **The grouped analysis menu.**
  - `features/analysis/model/registry.ts` holds the six groups of the design and today's four tools.
  - `AnalysisMenu.view.tsx` replaces `AnalysisButtons.view.tsx` and renders only groups that have tools. A2–A6 add entries to `ANALYSIS_TOOLS`.
- **`Button` honours `aria-disabled`.** It stays focusable and ignores presses, as it does when busy. Before this, the primitive overwrote `aria-disabled`, which is why the tool buttons had been hand-made `.btn` buttons.
- **The parameter form** uses shadcn `Checkbox`, `Select`, `Input` and `Label`. The checkboxes sit in a grid inside the fieldset, because Chrome does not lay out a fieldset as a grid.
- **The region chip, the popup's candidates and *Dùng làm vùng*** use `Button`/`Input`. The row action now reads *Dùng làm vùng* (F4); its accessible name is unchanged.
- **Below 1100 px, drawing a region folds Mục lục** (`foldContentsFor` / `releaseContentsFold` in the shell store) and restores it afterwards (F3).
  - The dock and the drawing never reopen the panel on each other.
  - A reader who toggles the panel by hand wins.
- **Command palette:** a `Phân tích: <tool>` command for every tool. It opens the Vùng phân tích menu and hands the tool over through `analysis/model/request.store.ts`. A tool that suits the region opens; one that does not puts its reason on the chip. Either way its button takes focus.
- **Result card:** the number font only on numeric summary values.
- **Deleted legacy CSS:**
  - `.tool-section`, `.tool-heading`, `.tool-buttons`, `.measure-value*`;
  - `.analysis-tool*`, `.roi-status*` (`shell.css`);
  - `.analysis-card*`, `.analysis-rows/row*`, `.analysis-layers*`, `.analysis-attribution`, `.roi-candidate*`, `.roi-chip-muted`, `.use-as-roi` (`main.css`).
- **Tailwind sources.** K2 opts converted files into Tailwind one by one through `@source` in `src/styles/app.css`. A1 adds:
  - `features/analysis/ui` and `features/analysis/index.tsx`;
  - `features/roi/ui`;
  - the two add-data files and `CatalogueLayersSection.view.tsx`.

  **A class in a file outside that list is never generated.** That is why `grid-cols-2` first rendered as one column.
- **Test setup:** a `scrollIntoView` shim for jsdom, which Radix Select calls.

## Checks

Run from the worktree, with Vite on 5177 and the API on 13002 (see "Running the worktree" below).

| Check | Result |
|---|---|
| `npm run test:web` | 220 files, 1676 tests pass (`main`: 1651) |
| `npm run lint:web` | 0 errors; the same 12 warnings as `main` |
| `npm run build:web` | passes |
| `verify:analysis` (new) | 36 PASS at 768, 1100 and 1440 |
| `verify:map-shell` | 66 PASS, 3 SKIPPED (signed-in group 6; no `VERIFY_EMAIL`), the same as at K4 |
| `verify:legacy-styles --compare` | 279 differences, all inside the tool menus (35 changed, 58 missing, 35 added per page on `/`, `/ban-do` and `/du-lieu`) |

On the legacy-styles comparison:
- The baseline was saved from the worktree before Task 1.
- There are none outside the tool menus.
- "Missing" and "added" are expected when elements move under a `data-slot` primitive, which the script skips.

Not checked: the signed-in pages, and the candidates popup, which needs a map click.

## Found on the way

- **The live GeoServer ran out of heap memory** at 15:35 UTC, during repeated `verify:analysis` runs, and stopped answering until the user restarted it.
  - The container is `webatlas-geoserver-1`, running since 12 Nov, with `GEOSERVER_JAVA_OPTS -Xmx1g` and `JAVA_OPTS -Xmx2048m`.
  - Browser scripts that load the basemap many times in a row are enough to tip it.
  - Follow-up: raise its heap, and run the verify scripts once per change, not in loops.
- **F6, unchanged:** GeoServer answers 400 for zoom 7 basemap tiles (`basemap`, `basemap_roads`, `bm_water`, `bm_railways`, gridset EPSG:900913), and under load some error tiles come back without CORS headers. `verify:analysis` counts them as a NOTE.
- **F6, unchanged:** at 768 px the scale slider's "cấp tỉnh" label overlaps the coordinates in the status bar.

## Running the worktree

A worktree API does not see the main checkout's flood frames (`packages/atlas-data/data/cache/flood/frames` is gitignored). Without them, `verify:map-shell` group 7 fails with "the scenario did not load". Start it with `FLOOD_FRAMES_DIR` pointing at the main checkout's cache:

```bash
cd .superpowers/wt-analysis/apps/api
FLOOD_FRAMES_DIR=/home/ngoquockhanh/webatlas/packages/atlas-data/data/cache/flood/frames \
API_PORT=13002 API_HOST=127.0.0.1 CORS_ORIGIN=http://127.0.0.1:5177 WEB_ORIGIN=http://127.0.0.1:5177 \
  ../../../../node_modules/.bin/tsx src/start.ts
cd ../web && VITE_API_BASE_URL=http://127.0.0.1:13002 ../../../../node_modules/.bin/vite --port 5177 --strictPort --host 127.0.0.1
```

Ports 5173–5175 and 13001 belong to other checkouts.

## Deferred

- The print page still uses `.analysis-summary`, `.analysis-note` and `.analysis-actions`; they go when the print page is converted.
- The catalogue picker's own markup (`catalogue-search`, `input`, `hint`, `badge`) is still legacy. A1 only replaced its layout classes.
- **Plan deviation:** tool menu headings stay 13 px / 650, which is what was on screen, not the 12 px `ink-2` the plan guessed.
