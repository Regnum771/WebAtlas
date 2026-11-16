/**
 * Proves in a real browser that every analysis tool works in the K3/K4 map (design
 * 2026-11-16-analysis-tools-refresh, A1), at 768x900, 1100x900 and 1440x900, signed out. Each
 * check prints one PASS, FAIL or NOTE line:
 *
 *   1. Vùng phân tích shows its tool groups, every tool, and the no-region line; the menu stays
 *      inside the stage and clear of the status bar.
 *   2. Starting a drawing folds the contents panel below 1100 px, and leaves it at 1100 px and up.
 *   3. A drawn box becomes the region; Chọn trong vùng, Gần nhất and Thống kê độ cao are enabled,
 *      Trắc diện độ cao is disabled with its reason.
 *   4. Each of those three runs with its defaults: the dock shows its result on Phân tích, Gần nhất
 *      lists features with Dùng làm vùng (Chọn trong vùng does, or says it found none), and the
 *      status bar stays uncovered.
 *   5. Xuất CSV downloads a CSV whose first line is a header.
 *   6. Dùng làm vùng on Gần nhất's first row makes that feature the region.
 *   7. A drawn line runs Trắc diện độ cao; its Bảng view lists the samples.
 *   8. A picked point runs Gần nhất; Chọn trong vùng asks for a radius until 5 km is applied.
 *   9. Ctrl K → "trac dien" → Phân tích: Trắc diện độ cao opens the menu with that tool focused.
 *  10. No page or console errors. GeoServer tile 400s are counted as a NOTE (design F6).
 *
 * A screenshot per step and width goes to --out, and so does the CSV. Exits 1 on any FAIL.
 *
 * Run: npm run verify:analysis -w @webatlas/web -- --out <dir>
 * Needs: the Docker stack, the API and `npm run dev:web`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const outArg = process.argv.indexOf('--out');
const OUT = resolve(outArg === -1 ? join(tmpdir(), 'verify-analysis') : process.argv[outArg + 1]);
const VIEWPORTS = [768, 1100, 1440].map((width) => ({ width, height: 900, deviceScaleFactor: 1 }));
const DOCK = 'aside[aria-label="Dự báo và phân tích"]';
const ANALYSIS_GROUP = '[role="group"][aria-label="Phân tích"]';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = false;
function line(status, vp, id, name, detail = '') {
  if (status === 'FAIL') failed = true;
  console.log(`${status.padEnd(7)} ${String(vp).padEnd(4)} ${id.padEnd(3)} ${name}${detail ? `: ${detail}` : ''}`);
}
const check = (ok, vp, id, name, detail) => line(ok ? 'PASS' : 'FAIL', vp, id, name, ok ? '' : detail);

/** Helpers run in the page. */
const PAGE_HELPERS = () => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height };
  };
  const shown = (el) => Boolean(el && el.checkVisibility?.() !== false && el.getClientRects().length > 0);
  window.__va = {
    rect,
    shown,
    menu: () => document.querySelector('.tool-menu[aria-label="Vùng phân tích"]'),
    menuOpen() { return shown(this.menu()); },
    panelShown: () => shown(document.querySelector('[aria-label="Bảng bản đồ"]')),
    dock: () => document.querySelector('aside[aria-label="Dự báo và phân tích"]'),
    /** The tools of the Phân tích group: [label, disabled, description]. */
    tools() {
      return [...document.querySelectorAll('[role="group"][aria-label="Phân tích"] button[data-analysis-tool]')].map((b) => {
        const ids = (b.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
        return [b.textContent.trim(), b.getAttribute('aria-disabled') === 'true', ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')];
      });
    },
    groupHeadings: () => [...document.querySelectorAll('[role="group"][aria-label="Phân tích"] h4')].map((h) => h.textContent.trim()),
    chip: () => document.querySelector('.tool-menu[aria-label="Vùng phân tích"] [role="status"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
    /** The centre of the largest part of the map stage that no menu, panel or dock covers. */
    freePoint() {
      const stage = rect(document.querySelector('.map-stage-map'));
      let left = stage.x + 50, right = stage.r - 60;
      const menu = this.menu();
      if (shown(menu)) right = Math.min(right, rect(menu).x - 10);
      const panel = document.querySelector('[aria-label="Bảng bản đồ"]');
      if (shown(panel)) left = Math.max(left, rect(panel).r + 10);
      const dock = this.dock();
      if (shown(dock)) right = Math.min(right, rect(dock).x - 10);
      return { x: (left + right) / 2, y: stage.y + stage.h * 0.45, room: right - left };
    },
    barProblems() {
      const out = [];
      const bar = document.querySelector('[data-slot="status-bar"]');
      if (!bar) return ['no status bar'];
      const b = rect(bar);
      for (const [name, x] of [['left end', b.x + 3], ['right end', b.r - 3]]) {
        const hit = document.elementFromPoint(x, b.y + b.h / 2);
        if (!bar.contains(hit)) out.push(`${name} is covered by ${hit?.tagName.toLowerCase()}.${String(hit?.className).split(' ')[0]}`);
      }
      return out;
    },
    menuProblems() {
      const out = [];
      const m = rect(this.menu());
      const stage = rect(document.querySelector('.map-stage-map'));
      const bar = rect(document.querySelector('[data-slot="status-bar"]'));
      if (m.x < stage.x - 0.5 || m.r > stage.r + 0.5 || m.y < stage.y - 0.5) out.push('outside the stage');
      if (bar && m.b > bar.y + 0.5) out.push(`ends at ${m.b}, under the status bar at ${bar.y}`);
      return out;
    },
  };
};

async function clickButton(page, name, scope = 'body') {
  const ok = await page.evaluate((name, scope) => {
    const b = [...document.querySelector(scope).querySelectorAll('button')]
      .find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === name);
    b?.click();
    return Boolean(b);
  }, name, scope);
  if (!ok) throw new Error(`no button "${name}" in ${scope}`);
}

async function openMenu(page) {
  if (!(await page.evaluate(() => window.__va.menuOpen()))) await clickButton(page, 'Vùng phân tích', '[data-slot="tool-stacks"]');
  await sleep(300);
}

async function closeDock(page) {
  await page.evaluate(() => document.querySelector('button[aria-label="Đóng khung phân tích"]')?.click());
  await sleep(300);
}

/** Clicks on the map at offsets (px) from the free area's centre, one after another. */
async function clickMap(page, offsets) {
  const p = await page.evaluate(() => window.__va.freePoint());
  for (const [dx, dy] of offsets) {
    await page.mouse.click(p.x + dx, p.y + dy);
    await sleep(250);
  }
  await sleep(2500);
  return p;
}

async function runTool(page, label) {
  await openMenu(page);
  await clickButton(page, label, ANALYSIS_GROUP);
  await sleep(300);
  await clickButton(page, 'Chạy');
  await page.waitForFunction(
    (label) => {
      const d = document.querySelector('aside[aria-label="Dự báo và phân tích"]');
      return d && window.__va.shown(d) && d.querySelector('[data-slot="analysis-result"] h3')?.textContent.trim() === label;
    },
    { timeout: 30000 }, label,
  ).catch(() => {});
  return page.evaluate(() => {
    const d = window.__va.dock();
    const r = d?.querySelector('[data-slot="analysis-result"]');
    return {
      title: r?.querySelector('h3')?.textContent.trim() ?? null,
      summaryRows: r?.querySelectorAll('tbody tr').length ?? 0,
      useButtons: r ? [...r.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Dùng làm vùng').length : 0,
      firstRow: r?.querySelector('ul li button')?.textContent.split(' · ')[0].trim() ?? null,
      empty: Boolean(r?.textContent.includes('Không tìm thấy đối tượng nào trong vùng này.')),
      bar: window.__va.barProblems(),
    };
  });
}

async function runViewport(browser, viewport) {
  const vp = viewport.width;
  const dir = join(OUT, String(vp));
  mkdirSync(dir, { recursive: true });
  const shot = (page, name) => page.screenshot({ path: join(dir, `${name}.png`) });
  const page = await browser.newPage();
  await page.setViewport(viewport);
  page.setDefaultNavigationTimeout(120000);
  let tile400 = 0;
  page.on('pageerror', (e) => line('FAIL', vp, '10', 'page error', String(e.message).split('\n')[0]));
  page.on('response', (r) => { if (r.status() === 400 && r.url().includes('/gwc/')) tile400 += 1; });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Basemap tiles that GeoServer refuses (400, or an error page without CORS headers) are the
    // design's F6, counted in check 10's NOTE, not failures of this script.
    const loc = m.location()?.url ?? '';
    if (loc.includes('/geoserver/gwc/') || m.text().includes('/geoserver/gwc/') || /status of 400/.test(m.text())) { tile400 += 1; return; }
    line('FAIL', vp, '10', 'console error', m.text().slice(0, 160));
  });
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });

  // Not networkidle: basemap tiles can keep the network busy for minutes on a loaded GeoServer.
  await page.goto(`${BASE_URL}/ban-do`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-slot="status-bar"]', { timeout: 60000 });
  await page.waitForSelector('[data-slot="tool-stacks"] button', { timeout: 60000 });
  await sleep(3000);
  await page.evaluate(PAGE_HELPERS);

  // 1. The menu.
  await openMenu(page);
  const tools = await page.evaluate(() => window.__va.tools());
  const headings = await page.evaluate(() => window.__va.groupHeadings());
  const menuProblems = await page.evaluate(() => window.__va.menuProblems());
  check(
    JSON.stringify(headings) === JSON.stringify(['Trong vùng', 'Khoảng cách', 'Địa hình và dòng chảy'])
      && tools.length === 4 && tools.every(([, off, why]) => off && why === 'Vẽ hoặc chọn một vùng trước.') && menuProblems.length === 0,
    vp, '1', 'menu groups, four tools waiting for a region, menu clear of the bar',
    `${headings.join('/')}; ${JSON.stringify(tools)}; ${menuProblems.join('; ')}`,
  );
  await shot(page, '1-menu');

  // 2 and 3. Draw a box.
  const panelBefore = await page.evaluate(() => window.__va.panelShown());
  await clickButton(page, 'Vẽ hình chữ nhật');
  await sleep(400);
  const panelWhile = await page.evaluate(() => window.__va.panelShown());
  check(
    vp < 1100 ? panelBefore && !panelWhile : panelWhile === panelBefore,
    vp, '2', vp < 1100 ? 'drawing folds the contents panel' : 'drawing leaves the contents panel',
    `before ${panelBefore}, while drawing ${panelWhile}`,
  );
  await clickMap(page, [[-30, -25], [30, 25]]);
  const chip = await page.evaluate(() => window.__va.chip());
  const afterBox = Object.fromEntries((await page.evaluate(() => window.__va.tools())).map(([l, off, why]) => [l, { off, why }]));
  check(
    /^Vùng phân tích: Hình vẽ · vùng · [\d.,]+ km²/.test(chip)
      && !afterBox['Chọn trong vùng'].off && !afterBox['Gần nhất'].off && !afterBox['Thống kê độ cao'].off
      && afterBox['Trắc diện độ cao'].off && afterBox['Trắc diện độ cao'].why === 'Cần một đường, ví dụ một con sông',
    vp, '3', 'a box becomes the region and enables the area tools', `${chip}; ${JSON.stringify(afterBox)}`,
  );
  await shot(page, '3-box');

  // 4 and 5. Run the three area tools.
  // Chọn trong vùng may find nothing where the box falls at this width; it must then say so.
  // Gần nhất always finds features, so it is the one that must offer Dùng làm vùng.
  for (const [id, label, lists] of [['4a', 'Chọn trong vùng', 'or-empty'], ['4b', 'Gần nhất', 'rows'], ['4c', 'Thống kê độ cao', 'none']]) {
    const r = await runTool(page, label);
    const listed = lists === 'none' || r.useButtons > 0 || (lists === 'or-empty' && r.empty);
    check(
      r.title === label && r.summaryRows > 0 && listed && r.bar.length === 0,
      vp, id, `${label} runs and shows its result in the dock`, JSON.stringify(r),
    );
    await shot(page, `4-${label}`);
    if (label === 'Gần nhất') {
      // 5. Xuất CSV.
      for (const f of readdirSync(dir)) if (f.endsWith('.csv')) rmSync(join(dir, f));
      await clickButton(page, 'Xuất CSV', DOCK);
      let csv = null;
      for (let i = 0; i < 20 && !csv; i++) {
        await sleep(250);
        csv = readdirSync(dir).find((f) => f.endsWith('.csv')) ?? null;
      }
      const first = csv ? readFileSync(join(dir, csv), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0] : '';
      check(Boolean(csv) && first.split(',').length > 1, vp, '5', 'Xuất CSV downloads a CSV with a header', csv ? first : 'no file');
      // 6. Dùng làm vùng.
      await page.evaluate(() => [...window.__va.dock().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Dùng làm vùng')?.click());
      await sleep(2500);
      await openMenu(page);
      const chosen = await page.evaluate(() => window.__va.chip());
      check(Boolean(r.firstRow) && chosen.includes(r.firstRow), vp, '6', 'Dùng làm vùng makes the feature the region', `${r.firstRow} → ${chosen}`);
      // Back to a drawn box for the next tool.
      await closeDock(page);
      await openMenu(page);
      await clickButton(page, 'Vẽ hình chữ nhật');
      await clickMap(page, [[-30, -25], [30, 25]]);
    }
    await closeDock(page);
  }

  // 7. A line and the profile.
  await openMenu(page);
  await clickButton(page, 'Vẽ đường');
  await sleep(300);
  await clickMap(page, [[-80, 40], [0, -30], [80, 30], [80, 30]]);
  const profile = await runTool(page, 'Trắc diện độ cao');
  // Radix tabs switch on mouse down, so press it with the mouse, not element.click().
  const tableTab = await page.evaluateHandle((dock) => [...document.querySelector(dock).querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Bảng'), DOCK);
  if (tableTab.asElement()) await tableTab.asElement().click();
  await sleep(400);
  // The profile's Bảng view is the result's longest table (the summary has a few rows).
  const sampleRows = await page.evaluate((dock) => Math.max(0, ...[...document.querySelectorAll(`${dock} [data-slot="analysis-result"] table`)]
    .map((t) => t.querySelectorAll('tbody tr').length)), DOCK);
  check(profile.title === 'Trắc diện độ cao' && sampleRows > 10 && profile.bar.length === 0, vp, '7', 'a line runs Trắc diện độ cao and its Bảng lists the samples', `${JSON.stringify(profile)}; ${sampleRows} rows`);
  await shot(page, '7-profile');
  await closeDock(page);

  // 8. A point: Gần nhất runs; Chọn trong vùng waits for a radius.
  await openMenu(page);
  await clickButton(page, 'Chọn một điểm');
  await sleep(300);
  await clickMap(page, [[0, 0]]);
  let pt = Object.fromEntries((await page.evaluate(() => window.__va.tools())).map(([l, off, why]) => [l, { off, why }]));
  const asksRadius = pt['Chọn trong vùng'].off && /^Thêm bán kính/.test(pt['Chọn trong vùng'].why);
  const near = await runTool(page, 'Gần nhất');
  await closeDock(page);
  await openMenu(page);
  await clickButton(page, 'Bán kính', '.tool-menu[aria-label="Vùng phân tích"] [role="status"]');
  await sleep(200);
  await clickButton(page, '5 km');
  await sleep(2500);
  pt = Object.fromEntries((await page.evaluate(() => window.__va.tools())).map(([l, off, why]) => [l, { off, why }]));
  const within = pt['Chọn trong vùng'].off ? { title: null } : await runTool(page, 'Chọn trong vùng');
  check(asksRadius && near.title === 'Gần nhất' && within.title === 'Chọn trong vùng', vp, '8', 'a point runs Gần nhất; Chọn trong vùng runs once a radius is set',
    `asks radius ${asksRadius}; ${near.title}; ${within.title}`);
  await shot(page, '8-point');
  await closeDock(page);

  // 9. The palette.
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await page.waitForSelector('[role="dialog"]', { timeout: 3000 }).catch(() => {});
  await page.keyboard.type('trac dien');
  await sleep(500);
  const picked = await page.evaluate(() => {
    const o = [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim() === 'Phân tích: Trắc diện độ cao');
    o?.click();
    return Boolean(o);
  });
  await sleep(600);
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-analysis-tool'));
  const menuOpen = await page.evaluate(() => window.__va.menuOpen());
  check(picked && menuOpen && focused === 'elevation_profile', vp, '9', 'the palette opens Trắc diện độ cao in the menu', `option ${picked}, menu ${menuOpen}, focus ${focused}`);
  await shot(page, '9-palette');

  // 10.
  line(tile400 ? 'NOTE' : 'PASS', vp, '10', 'GeoServer basemap tile errors (design F6, not this check)', tile400 ? `${tile400} requests or messages` : '');
  await page.close();
}

if (existsSync(OUT)) for (const vp of VIEWPORTS) rmSync(join(OUT, String(vp.width)), { recursive: true, force: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
try {
  console.log(`verify-analysis against ${BASE_URL}; screenshots in ${OUT}`);
  for (const viewport of VIEWPORTS) {
    try {
      await runViewport(browser, viewport);
    } catch (e) {
      line('FAIL', viewport.width, '-', 'run stopped', String(e.message).split('\n')[0]);
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
