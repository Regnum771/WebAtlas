# A1: analysis tools reskin, grouped menu and browser verification, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the analysis tools look and behave like the rest of the K3/K4 map. Specifically:
- the Vùng phân tích menu is grouped the way the design's tool menu is, so A2–A6 only add entries;
- every tool opens from the command palette;
- drawing a region below 1100 px leaves the map free;
- a browser script proves all of it at 768, 1100 and 1440 px.

No analysis behaviour changes. The API is not touched.

**Spec:** `docs/superpowers/specs/2026-11-16-analysis-tools-refresh-design.md`, findings F2–F5, "The tool menu", and sub-project A1.

**Tech stack:** React 19, Tailwind v4 tokens (`@theme static`, K1), the K2 primitives in `apps/web/src/shared/ui`, shadcn `checkbox`, `select`, `input` and `label`, vitest + Testing Library, puppeteer-core.

## Global Constraints

- **Presenter/view split unchanged.** Views stay passive. `useAnalysis`, `roi.store` and the shell store keep their contracts. New state goes into a model file with its own test.
- **Accessible names do not change** unless a task says so. `verify:map-shell`, the existing tests and the Trợ lý's DOM hooks rely on them:
  - `Vùng phân tích`, `Vẽ đa giác`, `Vẽ hình chữ nhật`, `Vẽ đường`, `Chọn một điểm`;
  - the tool labels;
  - `Chạy`, `Huỷ`, `Bỏ vùng phân tích`, `Bán kính (km)`, `Áp dụng bán kính`;
  - `Dùng <tên> làm vùng phân tích`.
- **Disabled tools stay focusable.** They keep `aria-disabled` and their reason through `aria-describedby`, as today (U-10).
- **Tests assert roles and text, not class names** (K-track rule).
- **Legacy CSS goes when its last user goes.** Delete the rules this plan frees from `src/styles/main.css` and `src/styles/shell.css`, and grep that no `.tsx` still names them.
- **Where to work.** In the `.superpowers/wt-analysis` worktree only. For browser checks, run Vite on 5177 and the API on 13002 from the worktree (`CORS_ORIGIN=http://127.0.0.1:5177`). Never use 5173–5175 or 13001, which belong to other checkouts.
- **Text.** Code comments are in English. User copy is Vietnamese, exactly as written here. Commit messages are in Vietnamese and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Checks before any claim of completion:**
  - `npm run test:web`
  - `npm run lint:web`
  - `npm run build:web`
  - `verify:analysis` (Task 7)
  - `verify:map-shell`, with no new FAIL

## File Structure

New:
- `apps/web/src/shared/ui/ToolSection.tsx` (+ test): a heading, a body, and an optional button row.
- `apps/web/src/features/analysis/model/registry.ts` (+ test): the groups and their tools.
- `apps/web/src/features/analysis/model/request.store.ts` (+ test): "open this tool", from the palette.
- `apps/web/src/features/analysis/ui/AnalysisMenu.view.tsx` (+ test): replaces `AnalysisButtons.view.tsx`.
- `apps/web/scripts/verify-analysis.mjs`, and an npm script `verify:analysis`.

Changed:
- `features/analysis/index.tsx`, `ui/AnalysisParams.view.tsx`
- `features/roi/ui/RoiChip.view.tsx`, `RoiCandidates.view.tsx`, `RoiDrawButtons.tsx`, `UseAsRoiButton.tsx`
- `features/add-data/index.tsx`, `ui/AddWmsForm.view.tsx`
- `features/catalogue/ui/CataloguePicker.view.tsx`, `CatalogueLayersSection.view.tsx`
- `features/shell/model/shell.store.ts`
- `features/command-palette/model/useCommandPalette.ts`, `ui/CommandPalette.view.tsx`
- `src/styles/main.css`, `src/styles/shell.css`

---

### Task 1: `ToolSection`, and the menu layout off legacy CSS

- [ ] `ToolSection({ title?, titleId?, children, actions? })`:
  - a `section` labelled by its heading, or a `div role="group"` with `aria-label` when there is no visible title;
  - the heading is 12 px, semibold and `ink-2`, as `.tool-heading` is today;
  - the body is a column with an 8 px gap; `actions` is a wrapping row with a 6 px gap;
  - a 1 px `line` rule separates consecutive sections, which `.tool-section + .tool-section` does today.

  Match today's computed sizes, so the move is visually neutral. Check them by screenshot at 1440 before and after (Task 7's script, menu only).
- [ ] Use it in:
  - `RoiDrawButtons` (Vẽ vùng);
  - `AddData` and `AddWmsForm`;
  - `CataloguePicker` and `CatalogueLayersSection`.
- [ ] Delete `.tool-section`, `.tool-heading` and `.tool-buttons` from `shell.css`.
- [ ] Tests: renders the title as a heading and labels the section with it; renders actions; has no title and uses `aria-label`.
- [ ] Commit: `refactor(web): ToolSection thay cho lớp CSS cũ của menu công cụ`

### Task 2: the tool registry and the grouped menu

- [ ] `registry.ts`:
  - `ANALYSIS_GROUPS`, an ordered list of `{ id, label }`:
    - `trong-vung` Trong vùng
    - `khoang-cach` Khoảng cách
    - `dia-hinh` Địa hình và dòng chảy
    - `raster` Raster
    - `thien-tai` Thiên tai
    - `thoi-gian` Theo thời gian
  - `ANALYSIS_TOOLS`, a list of `{ tool, group, label, icon }` for today's four:
    - Chọn trong vùng in `trong-vung`;
    - Gần nhất in `khoang-cach`;
    - Thống kê độ cao and Trắc diện độ cao in `dia-hinh`.

  `ROI_TOOLS` and `toolAvailability` stay where they are; the registry refers to them.
- [ ] `AnalysisMenuView`, which replaces `AnalysisButtonsView`:
  - one sub-heading per group that has tools, and empty groups are not rendered;
  - each tool is the K2 `Button` (`size="sm"`; `variant="solid"` and `aria-pressed` when active, `outline` otherwise), full width, icon plus label;
  - a disabled tool keeps `aria-disabled`, and its reason is a 12 px `ink-2` line under it, linked by `aria-describedby`;
  - with no region, the shared line `Vẽ hoặc chọn một vùng trước.` sits once, under the first group heading.

  The `role="group" aria-label="Phân tích"` wrapper stays (the Trợ lý and the verify scripts use it).
- [ ] Delete `AnalysisButtons.view.tsx` and its test. Move its cases to `AnalysisMenu.view.test.tsx`:
  - each tool's state;
  - the reasons, and the shared no-region line;
  - activating a tool calls `onOpen`;
  - a disabled tool does not;
  - group headings appear only for groups with tools.
- [ ] Delete `.analysis-tool`, `.analysis-tool > .btn` and `.analysis-tool-reason` from `shell.css`.
- [ ] Commit: `feat(web): menu phân tích theo nhóm (Trong vùng, Khoảng cách, Địa hình và dòng chảy…)`

### Task 3: the parameter form on the shadcn primitives

- [ ] `AnalysisParamsView`:
  - the title stays an `h3` in the `panel` text size;
  - the region line and the hint become `text-label text-ink-2`;
  - Lớp cần chọn becomes a `fieldset` of shadcn `Checkbox` + `Label`, two columns;
  - Lớp becomes a shadcn `Select`;
  - Số đối tượng and Số điểm lấy mẫu become `Input type="number"` with a `Label`; the min and max stay;
  - Chạy (`solid`) and Huỷ (`quiet`) sit in a row.
- [ ] In `index.tsx`, the "Kết quả ở khung Phân tích. Xem kết quả" line becomes `text-label` text plus a `Button variant="quiet" size="sm"` labelled `Xem kết quả`.
- [ ] Tests keep their role and text queries. Update the Select interaction to shadcn's (open the trigger, pick the option). Add a check that the number fields keep their bounds.
- [ ] Delete every `.analysis-*` rule from `main.css` (lines 563–575 today), after grepping for users.
- [ ] Commit: `refactor(web): biểu mẫu tham số phân tích dùng Checkbox, Select, Input của shadcn`

### Task 4: the region chip, the candidates and *Dùng làm vùng*

- [ ] `RoiChipView` keeps its five states and its behaviour, now in Tailwind:
  - a wrapping row, `text-label`, the label semibold and truncated, the measure in `font-num`;
  - each action (Bán kính, the presets, ✓, ✕, ×) is a `Button variant="quiet" size="sm"` or an `IconButton`, with the same accessible names;
  - the radius input becomes `Input type="number"`, 72 px wide;
  - the error line is `text-alarm` with its icon, and keeps `role="alert"`.
- [ ] `RoiCandidatesView`: a `text-label` list under a `line` rule. Each candidate's action is a `Button size="sm"` reading `Dùng làm vùng`, with its accessible name unchanged.
- [ ] `UseAsRoiButton`: a `Button size="sm" variant="outline"` reading `Dùng làm vùng` (F4), with its accessible name unchanged. It stays on one line in the result rows; the row's name truncates first.
- [ ] Delete from `main.css`: `.roi-chip-muted`, `.use-as-roi`, `.roi-candidates*` and `.roi-candidate*`. Delete from `shell.css`: every `.roi-status*` rule.
- [ ] Tests: the existing chip tests pass unchanged in intent (states, radius editor, Esc not closing the menu); the visible button text is `Dùng làm vùng`.
- [ ] Commit: `refactor(web): thẻ vùng phân tích và nút Dùng làm vùng theo giao diện mới`

### Task 5: fold the contents panel while drawing below 1100 px

- [ ] In the shell store, add `foldContentsFor(reason: 'drawing')` and `releaseContentsFold(reason)`, the same pattern as the dock:
  - folding from open records the panel's state and folds it;
  - releasing restores it, unless the reader toggled the panel in between (`toggleContents` clears the record, as it does for the dock);
  - the dock's own record and this one do not overwrite each other: closing the dock while drawing keeps the panel folded until the drawing ends.
- [ ] `RoiDrawButtons`:
  - when a drawing starts and `matchMedia('(max-width: 1099.98px)')` matches, call `foldContentsFor('drawing')`;
  - when it ends (finish, cancel, Esc or unmount), call `releaseContentsFold('drawing')`.

  At 1100 px and wider nothing changes.
- [ ] Tests in `shell.store.test.ts`:
  - fold then release restores;
  - a fold while the panel is already folded restores nothing;
  - the reader toggling in between wins;
  - interleaving with the dock.

  In `RoiDrawButtons.test.tsx`: start and cancel call the store at a narrow width (mocked `matchMedia`), and do not at a wide one.
- [ ] Commit: `feat(web): thu gọn Mục lục khi vẽ vùng ở màn hình hẹp`

### Task 6: every tool in the command palette

- [ ] `request.store.ts`: `requestAnalysisTool(tool)` and `useAnalysisRequest()`, a one-shot request taken by its consumer.
- [ ] `useAnalysis` takes a pending request: it calls `open(tool)` when the tool is available on the current region. Otherwise it leaves the menu showing the reason and focuses that tool's button.
- [ ] The palette's commands gain one entry per registry tool, labelled `Phân tích: <tên công cụ>` and filtered by the query like the others. Selecting one:
  1. closes the palette;
  2. `openTool('roi')`;
  3. `requestAnalysisTool(tool)`.

  `PaletteCommandId` widens to carry the tool, for example `{ id: 'analysis', tool }`. Keep the existing ids.
- [ ] Tests:
  - the palette lists the tools and filters them;
  - selecting one opens the Vùng phân tích menu with that tool active when a region exists;
  - with no region, the tool's button gets focus and nothing runs.
- [ ] Commit: `feat(web): mở công cụ phân tích từ bảng lệnh (Ctrl K)`

### Task 7: `verify:analysis`

The script `apps/web/scripts/verify-analysis.mjs` follows `verify-map-shell.mjs`'s conventions:
- `CHROME_PATH` and `BASE_URL`;
- `--out` for screenshots;
- one PASS, FAIL or SKIPPED line per check;
- exit 1 on any FAIL.

It runs at 768, 1100 and 1440 × 900, signed out. Checks:

- [ ] **1. Menu.** Opening Vùng phân tích shows the groups that have tools, and the four tools with the no-region reason. The menu is inside the stage and clear of the status bar.
- [ ] **2. Drawing room (F3).** Pressing Vẽ hình chữ nhật at 768 folds the contents panel, so the map's centre half is free. At 1440 the panel stays.
- [ ] **3. Box region.** Draw a box about 40 × 40 km at a fixed view (Lâm Đồng, so results are stable). The chip shows `Vùng phân tích: Hình vẽ · vùng · … km²`. Chọn trong vùng, Gần nhất and Thống kê độ cao are enabled; Trắc diện độ cao is disabled with its reason.
- [ ] **4. Each tool runs.** For each of Chọn trong vùng, Gần nhất and Thống kê độ cao, run it with its defaults. Then:
  - the dock opens on Phân tích with the tool's title and at least one summary row;
  - for the first two, at least one result row with `Dùng làm vùng`;
  - the status bar is not covered (reuse map-shell's `barProblems`).
- [ ] **5. Xuất CSV.** Downloads a file whose first line is the CSV header. Use the CDP download behaviour into `--out`.
- [ ] **6. Dùng làm vùng.** Pressing it on the first Gần nhất row makes the chip name that feature.
- [ ] **7. Line region.** Draw a three-point line, finishing by clicking the last point again. Trắc diện độ cao runs; the dock shows the chart and its Bảng view lists the samples.
- [ ] **8. Point region.** Pick a point. Gần nhất runs; Chọn trong vùng shows `Thêm bán kính…` until a 5 km radius is applied, then runs.
- [ ] **9. Palette.** Ctrl K, type `trắc diện`, choose `Phân tích: Trắc diện độ cao`, and the menu opens with it focused.
- [ ] **10. Console.** No page errors and no console errors, except GWC tile 400s, which are counted and reported as a NOTE (F6, not this plan's).
- [ ] Add a README entry in `apps/web/scripts/README.md`, and the npm script.
- [ ] Commit: `test(web): verify:analysis — mọi công cụ phân tích trong trình duyệt ở 768, 1100, 1440`

### Task 8: wrap up

- [ ] Run every check in Global Constraints. Run `verify:legacy-styles --compare` against a baseline saved from `main` before Task 1. The only differences allowed are inside the Vùng phân tích menu, the region chip, the candidates popup section, the Thêm dữ liệu menu and the catalogue picker; list them in the hand-off.
- [ ] Screenshots at three widths, against the design's findings, in the hand-off.
- [ ] Hand-off: `docs/superpowers/handoff/<date>-a1-analysis-reskin.md`, covering the results, the screenshots folder, F6 as logged, and anything deferred.
