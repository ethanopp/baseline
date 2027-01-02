// `bun run fit`: whether every page fits the screen and every chart fills its box and shows its values,
// and whether the page stays put behind an open workout sheet, measured
// offline in headless Chromium. Builds the UI, seeds the fit fixtures (in src/server/analytics/:
// cardio.fixture.ts, overview.fixture.ts for the other pages with every source's data, settings.fixture.ts
// for Settings with long workout types and muscle names lists, and
// charts.fixture.ts for the movement chart and a Peloton sheet) into scratch databases, serves each on a free local port with every vendor
// call refused, and drives the system's Chromium ($CHROMIUM, else chromium, chromium-browser or
// google-chrome) over the DevTools protocol. Fails when the Cardio page scrolls down at 1440x900,
// for All or for one type, on Per heartbeat or on Pace, with or without a VO2 max figure (the Cardio
// fixture again with VO2 max on every day of scores), or has no VO2 max figure on that fixture, or
// there, for All, its fitness trend has fewer than two lines, or a focused
// tip without a row and a coloured dot for each line that day; when the Overview scrolls down at 1440x900 or 2000x1650
// (either page, and Body and Strength, at All time too), or at 2000x1650
// is narrower than the window or leaves its bottom empty, or its muscle figures, as drawn, leave
// their card empty; when, at 1440x900, 2000x1650 or 390x844, the muscle load card has hover text or a
// figure in a muscle's label; when, at 1440x900, the muscle load card has a note under its title or its
// Fresh, Recovering and Fatigued groups, beside the figures, do not split its body's height; when Body, Strength, Workout
// History, Strength without its score card, Cardio (also without its effort and body signals cards, and with VO2 max) or Settings (also
// with long workout types and muscle names lists, and at 1280x720, 1440x780 and 1512x860 as well), at
// either size, scrolls down or sideways, is narrower than the window less its padding, leaves its bottom
// empty under any card of its last row or under a card's chart, or (at 1440x900) has a long list that is
// not cut by its card, or on a phone has a list that is, or leaves more than a little under the last row
// of a muscle list that does not scroll; when Settings, at any of those sizes, leaves out a source or
// measure row, or has a card cut short that does not scroll inside itself, or at 1280x720 its Sources
// card does not scroll inside itself; when hovering, focusing or (on a phone) tapping a Strength muscle
// bar shows no tip, or a top row's tip is out of the window, a mouse leaving leaves it, ArrowDown does not
// move it to the next row, or a swipe up from a bar leaves one; when changing what such a list shows leaves it part way down; when pressing
// 30 days leaves Workout History's older workouts listed; when, at 390x844, choosing a
// movement by press or by Enter does not bring its row, name and whole chart on screen, chart under
// row, or loses the effort filter or the focus, or when loading Strength scrolls the page; when, at
// 1440x900, 2000x1650 or 390x844, a Strength region does not leave only its muscles' rows, makes the
// page scroll down (on a computer) or sideways, or leaves the score card other than the region's one figure
// and line (four under All); when, at
// 1440x900, 2000x1650 or 390x844, the chosen movement's card is not titled "<movement> One Rep Max"
// (or "Heaviest"), its effort bar has no segment, a cut-off label or a segment for an empty zone, or a
// movement dropdown is not the search box's height, border and corners; when an old
// #movements address does not open the Strength page; when Body's cards are not each a full-width row,
// or a day hovered, clicked (after another chart was) or, on a phone, tapped on one of its charts is not
// shown at one place on all four, with "No reading" where there is none, or stays once the mouse leaves, or
// a sideways drag on one does not move it, or a tip left by that drag does not clear when a card title is
// tapped, or a Body card has a line of its readings; when a page scrolls
// sideways on a 390 px phone; when any chart's drawing is not the size the chart is drawn at; when hovering the Overview's cardio
// chart, focusing a trend chart, a cardio week or a heatmap day, pressing ArrowLeft on a trend
// chart, or tapping one shows no values (or the wrong ones); when, at 390x844, a swipe up from a Body
// chart, the fitness trend or a heatmap day does not scroll the page or leaves a tip, or a sideways swipe
// from a heatmap day does not scroll its grid, scrolls the page or leaves a tip; or when the heatmap has no January
// label, or scrolls sideways at 1440x900, or cuts off its newest week at 390 px or 800 px (on load,
// after a reload, or after the window narrows from 1440 px), or hides its weekday labels, or covers
// its newest week or a day moved to with the arrow keys with them, at 390 px or 800 px; or when, on
// the Overview or Workout History, the wheel scrolls the page behind an open workout sheet,
// closing the sheet leaves the page anywhere but where it was or the focus off what opened it (after
// paging in it too), or the page then no longer scrolls, all of it for a source's dialog on Settings as well; or
// when Workout History's own list moves behind an open sheet; or when a sheet taller than its window,
// at 390x844, 1440x900 or 2000x1650, opens scrolled down, with its title out of view or without focus in
// it, is not as tall as the window less the backdrop's margins, does not scroll inside itself, lets the
// backdrop scroll or the page scroll or gain a scrollbar, or Tab, Tab past its last control (to its X)
// or Shift+Tab as its first key leaves it, or Escape then does not close it, or scrolled to its bottom
// its X is not at its top right or it has a Close button with words, or, on a computer, a click on the
// backdrop does not close it with focus back on what opened it, or a press from it to the backdrop
// does; or when an open source's dialog or ride's sheet is not full screen on a phone, or on a computer
// is not 960 px wide (less, in a narrower window) with 16 px of backdrop either side; or when, on
// Settings at 1440x900, 2000x1650 or 390x844, a source has no settings button, or its
// dialog leaves the window, scrolls sideways, lets Tab out, does not close by Escape with focus back on
// the button, hides a refused sign-in's error (in it, or on the page once the person has gone Back from
// Settings) or keeps its password, or Disconnect does not close it
// and leave the row "Not connected", or a connected source's Sync is not an icon button the size of its
// settings button with a name and a tip; or when, on Settings at those sizes, the action buttons are not
// all one height or a form's buttons do not sit side by side, or in its open source dialog its buttons
// are not one compact height; or when a typed max heart rate, birthday or minimum workout length is not
// saved when left or on Enter, not cleared when emptied, or one that is not valid (a part-erased date
// or "-" included) is saved, clears it or does not say why; or when, on any page or Settings at
// 1440x900, 2000x1650 or 390 px, the logo in the top bar does not load, is not square and as tall as
// the title and subtitle together, or is not left of them with Settings to their right, a card's
// title is not 17 px in from its card's corner, the totals beside the heatmap have a label over
// them, a trend or line chart has no dates under it, or dates that
// overlap or leave it (at the default range or All time), or the date filter is not at the right of the
// tab row (under it on a phone), makes that row taller, or shows on a page where nothing follows it, or Cardio's type
// filter is not beside it (above it on a phone); or when
// a ride's sheet, at 1440x900, 2000x1650 or 390 px, does not show its six heart rate zones, or it or
// the page scrolls sideways; or when, at 390x844, any page's own tab is not wholly in view in the tab bar
// once the page has opened (which must not scroll the page or move the focus), Workout History's after a
// reload or a change of address, the Overview's after going Back, or Body's when tabs before it come
// late, or Body's and Workout History's after turning to 844x390 and back or after opening at 844x390
// and turning upright (which must not scroll the page or move the focus); or when, at 844x390 or
// 932x430, opened there or turned there from upright and back, a Strength card's content is taller than
// a card that does not scroll inside itself, or two Strength cards overlap (upright again too); or when
// new data moves a tab bar scrolled by hand; or when, at 1440x900, 2000x1650 or 390 px,
// choosing a muscle (a tag by click, a figure's region by Enter) or a cardio effort week (by click, on
// the Overview and on Cardio) opens no workout sheet, opens one not on its first workout, draws a list
// under the card, or closing it does not give focus back to what opened it.
// `--shots=DIR` also saves a screenshot of each view there.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOW, seedCardio } from '../src/server/analytics/cardio.fixture';
import { RIDE, seedCharts } from '../src/server/analytics/charts.fixture';
import { SESSION_DAY, seedMergeSessions } from '../src/server/analytics/merge.fixture';
import { seedOverview } from '../src/server/analytics/overview.fixture';
import { seedLongLists } from '../src/server/analytics/settings.fixture';
import { createApp } from '../src/server/app';
import { openDb } from '../src/server/db';
import { LARGE_SCREEN, ONE_SCREEN } from '../src/web/layout';
import { PAGES, type PageId } from '../src/web/pages';

const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice('--shots='.length) ?? null;
const scratch = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
const cleanups: (() => unknown)[] = [() => rmSync(scratch, { recursive: true, force: true })];

function browserPath(): string {
  for (const name of [process.env.CHROMIUM, 'chromium', 'chromium-browser', 'google-chrome']) {
    const found = name && Bun.which(name);
    if (found) return found;
  }
  throw new Error('No Chromium found: set CHROMIUM to its path');
}

/** One DevTools connection to a page: `send` a command and wait for its answer. */
async function devtools(url: string) {
  const ws = new WebSocket(url);
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  let next = 0;
  const waiting = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = <T = unknown>(method: string, params: object = {}): Promise<T> =>
    new Promise((ok, fail) => {
      const id = ++next;
      waiting.set(id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result as T)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async <T>(expression: string): Promise<T> =>
    (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  return { send, evaluate, close: () => ws.close() };
}

type Page = Awaited<ReturnType<typeof devtools>>;

async function until(page: Page, what: string, expression: string) {
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate<boolean>(expression)) return;
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** When each page has every card loaded: its own cards shown and nothing still loading. */
const NOT_BUSY = `!document.querySelector('[aria-busy="true"]:not(button)')`;
const LOADED = {
  cardio: `!!document.querySelector('.cardio-strip') && ${NOT_BUSY}`,
  overview: `!!document.querySelector('.kpis .kpi') && !!document.querySelector('.heatmap') && !!document.querySelector('.cardio-chart') && ${NOT_BUSY}`,
  workouts: `!!document.querySelector('.workout-open') && ${NOT_BUSY}`,
  body: `!!document.querySelector('.body-grid .card') && ${NOT_BUSY}`,
  strength: `!!document.querySelector('.strength-page .movement-row') && ${NOT_BUSY}`,
  settings: `!!document.querySelector('.settings-page .muscle-names') && ${NOT_BUSY}`,
} as const;

/** Rows measured on each page, by selector, for the report. */
const ROWS: Record<keyof typeof LOADED, Record<string, string>> = {
  cardio: { filter: '[aria-label="Workout type"]', strip: '.cardio-strip', middle: '.cardio-middle', bottom: '.cardio-bottom' },
  overview: { kpis: '.kpis', activity: '.heatmap', pair: '.overview > .card-pair' },
  workouts: { list: '.workout-list' },
  body: { cards: '.body-grid' },
  strength: { top: '.strength-top', movements: '.movements', muscles: '.muscle-list', list: '.movement-rows' },
  settings: { grid: '.settings-page' },
};

/** The pages whose tab row has the date filter: those with a chart of dated values, and Workout History, whose list it narrows. */
const FILTERED: readonly (keyof typeof LOADED)[] = ['overview', 'body', 'strength', 'cardio', 'workouts'];
/** Presses a button of the date filter. */
const rangeButton = (label: string) => `[...document.querySelectorAll('.date-filter button')].find((b) => b.textContent === '${label}').click()`;
/** Presses Strength in Workout History's type filter. */
const strengthOnly = `[...document.querySelectorAll('.workouts-filters button')].find((b) => b.textContent === 'Strength').click()`;
/** Where every card's title sits, in px from the card's left and top edges: a 1 px border and 16 px of padding. */
const TITLE_AT = 17;
/** Laptop windows Settings must fit without scrolling down, the first the smallest (design.md, Settings). */
const SETTINGS_SIZES = [[1280, 720], [1440, 780], [1512, 860]] as const;

/** The tallest the tab row may be on a computer, in px: the tabs' own height, so the filter costs the page nothing. */
const TABS_ROW = 41;

/**
 * The pages that fill the window with one part (`fills`), the cards of its last row (`last`), each of
 * which must reach the bottom, and the long lists in it that scroll in their cards. `bare`: on the
 * database whose Cardio page has no effort and no body signals card. `vo2`: on the Cardio database
 * with a VO2 max figure. `unscored`: on the Overview's
 * database without strength scores, so Strength has no score card. `long`: on the Overview's database
 * with Settings' workout types and muscle names lists longer than a computer's screen holds. `rows`: a list whose rows share its
 * height, so when it does not scroll it leaves no more than EMPTY_BOTTOM under its last row. `sizes`: computer windows to
 * check besides ONE_SCREEN and LARGE_SCREEN.
 */
const FILLED: readonly {
  view: keyof typeof LOADED;
  label: string;
  fills: string;
  last: string;
  lists: readonly string[];
  fixture?: 'bare' | 'vo2' | 'unscored' | 'long';
  rows?: { list: string; row: string };
  sizes?: readonly (readonly [number, number])[];
}[] = [
  { view: 'body', label: 'Body', fills: '.body-grid', last: '.body-grid > :last-child', lists: [] },
  {
    view: 'strength',
    label: 'Strength',
    fills: '.strength-page',
    last: '.strength-page > :last-child > *',
    lists: ['.muscle-list', '.movement-rows'],
    rows: { list: '.muscle-list', row: '.muscle-row' },
  },
  {
    view: 'strength',
    label: 'Strength, no scores',
    fills: '.strength-page',
    last: '.strength-page > :last-child > *',
    lists: ['.muscle-list', '.movement-rows'],
    fixture: 'unscored',
    rows: { list: '.muscle-list', row: '.muscle-row' },
  },
  { view: 'workouts', label: 'Workout History', fills: '.workouts', last: '.workouts', lists: ['.workout-list'] },
  { view: 'cardio', label: 'Cardio', fills: '.cardio-page', last: '.cardio-bottom > *', lists: [] },
  { view: 'cardio', label: 'Cardio, no effort or signals', fills: '.cardio-page', last: '.cardio-bottom > *', lists: [], fixture: 'bare' },
  { view: 'cardio', label: 'Cardio, VO2 max', fills: '.cardio-page', last: '.cardio-bottom > *', lists: [], fixture: 'vo2' },
  {
    view: 'settings',
    label: 'Settings',
    fills: '.settings-page',
    last: '.settings-column > :last-child',
    lists: ['.rankings'],
    sizes: SETTINGS_SIZES,
  },
  {
    view: 'settings',
    label: 'Settings, long lists',
    fills: '.settings-page',
    last: '.settings-column > :last-child',
    lists: ['.rankings', '.workout-type-choices', '.muscle-lists'],
    fixture: 'long',
    sizes: SETTINGS_SIZES,
  },
];

/** The frame's padding, both sides. */
const FRAME_PADDING = 32;
/** The most a page may leave under its last row, in px: the frame's padding and a little. The
 * Overview's muscle card may leave no more under its figures or its content, and on a page in FILLED
 * no card may leave more under its chart. */
const EMPTY_BOTTOM = 40;

type Measure = {
  /** The window asked for, not `innerWidth`: an emulated phone widens that to fit a page that is too wide. */
  width: number;
  height: number;
  scrollWidth: number;
  scrollHeight: number;
  rows: Record<string, number>;
  mainWidth: number;
  /** The bottom of the Overview's last row, in px from the top of the page. */
  pairBottom: number;
  /** Charts whose drawing (viewBox) is not the size the chart is drawn at, by more than 1 px. */
  letterboxed: string[];
};

async function measure(page: Page, name: string, rows: Record<string, string>, asked: { width: number; height: number }): Promise<Measure> {
  // A moment for the charts to take their measured width.
  await Bun.sleep(400);
  const seen = await page.evaluate<Omit<Measure, 'width' | 'height'>>(`(() => {
    const h = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? 0);
    const rows = ${JSON.stringify(rows)};
    return {
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      rows: { page: h('main'), header: h('.topbar') + h('nav'), ...Object.fromEntries(Object.entries(rows).map(([k, sel]) => [k, h(sel)])) },
      mainWidth: Math.round(document.querySelector('main').getBoundingClientRect().width),
      pairBottom: Math.round((document.querySelector('.overview > .card-pair')?.getBoundingClientRect().bottom ?? 0) + scrollY),
      letterboxed: [...document.querySelectorAll('.chart-box > svg')].flatMap((svg) => {
        const drawn = svg.getBoundingClientRect();
        const box = svg.viewBox.baseVal;
        const name = svg.getAttribute('class') ?? svg.getAttribute('aria-label');
        const size = (r) => Math.round(r.width) + 'x' + Math.round(r.height);
        return Math.abs(drawn.width - box.width) > 1 || Math.abs(drawn.height - box.height) > 1 ? [name + ' ' + size(box) + ' in ' + size(drawn)] : [];
      }),
    };
  })()`);
  const m = { ...asked, ...seen };
  if (shots) {
    const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  }
  return m;
}

async function main(): Promise<number> {
  const outDir = join(scratch, 'dist');
  const build = Bun.spawn(['bun', 'x', 'vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if ((await build.exited) !== 0) throw new Error('vite build failed');

  const refuse = (async () => {
    throw new Error('the fit check makes no network calls');
  }) as unknown as typeof fetch;
  // One scratch database and server per fixture: the Cardio page's, the same without heart rate,
  // workout lengths or daily scores (so no effort, not even an estimate, and no body signals), the
  // Cardio page's again with VO2 max on every day of scores, the Overview's with every source's data
  // (and again with Settings' long lists), and the charts neither draws.
  const serve = (name: string, seed: (db: ReturnType<typeof openDb>) => void, vendor = refuse) => {
    const db = openDb(join(scratch, name));
    cleanups.push(() => db.close());
    seed(db);
    const app = createApp({ db, env: {}, fetch: vendor, now: () => NOW, sleep: async () => {} }, { staticDir: outDir });
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    cleanups.push(() => server.stop(true));
    return server.url;
  };
  const cardioUrl = serve('data', seedCardio);
  const bareUrl = serve('bare', (db) => {
    seedCardio(db);
    db.run('DELETE FROM daily_scores');
    db.run('UPDATE workout_summaries SET avg_hr = NULL, hr_series = NULL, duration_s = NULL');
  });
  const vo2Url = serve('vo2', (db) => {
    seedCardio(db);
    db.run('UPDATE daily_scores SET vo2_max = 44.5 + (julianday(day) % 7) * 0.2');
  });
  const fullUrl = serve('full', seedOverview);
  const unscoredUrl = serve('unscored', (db) => {
    seedOverview(db);
    db.run('UPDATE daily_scores SET strength_score = NULL, strength_upper = NULL, strength_lower = NULL, strength_core = NULL');
  });
  const longUrl = serve('long', seedLongLists);
  const chartsUrl = serve('charts', seedCharts);
  // A day of several workouts, whose sheet pages.
  const pagedUrl = serve('paged', (db) => {
    seedOverview(db);
    seedMergeSessions(db);
  });

  const browser = Bun.spawn(
    [
      browserPath(),
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${join(scratch, 'browser')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      // Containers often have no user namespaces for Chromium's sandbox; it only opens the local fixture page.
      '--no-sandbox',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  cleanups.push(() => browser.kill());
  // Chromium names its DevTools address on stderr once it listens.
  let port: string | null = null;
  const reader = browser.stderr.getReader();
  let seen = '';
  while (port === null) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`Chromium exited: ${seen}`);
    seen += new TextDecoder().decode(value);
    port = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(seen)?.[1] ?? null;
  }
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('Chromium has no page');
  const page = await devtools(target.webSocketDebuggerUrl);
  cleanups.push(() => page.close());
  // A headless page has no window focus, so focus events never fire; the probes below focus charts.
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });

  let current: keyof typeof LOADED = 'cardio';
  let asked = { width: 0, height: 0 };
  const open = async (view: keyof typeof LOADED, width: number, height: number, mobile: boolean, base = view === 'cardio' ? cardioUrl : fullUrl) => {
    current = view;
    asked = { width, height };
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await page.send('Page.navigate', { url: `${base}#${view}` });
    await until(page, `the ${view} page`, LOADED[view]);
  };
  /** The text of the tip beside the element `selector` finds, or '' when it shows none. */
  const tipBy = (selector: string) =>
    page.evaluate<string>(`(() => {
      const box = document.querySelector(${JSON.stringify(selector)})?.closest('.chart-box, .heatmap-body, .muscle-list-box');
      const tip = box?.querySelector(':scope > .chart-tip');
      return tip && !tip.hidden && tip.getBoundingClientRect().width > 0 ? tip.textContent : '';
    })()`);
  const focus = async (selector: string) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await Bun.sleep(100);
  };
  const SHIFT = 8;
  const press = async (key: string, code: number, modifiers = 0) => {
    // Enter acts on a button or form only with its text.
    const text = key === 'Enter' ? '\r' : undefined;
    for (const type of ['keyDown', 'keyUp'])
      await page.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, modifiers, ...(type === 'keyDown' && text ? { text } : {}) });
    await Bun.sleep(100);
  };
  /**
   * Swipes a finger from `from` by `dx`, `dy` px (touch emulation on); fails unless a tip showed when
   * the finger touched down, `scroller` (a selector; the page when absent) scrolls, the page does not
   * when another scroller is named, and no chart is left showing a tip.
   */
  const swipe = async (name: string, from: { x: number; y: number }, { dx = 0, dy = 0 }, scroller?: string) => {
    const at = (selector?: string) =>
      page.evaluate<number>(
        selector
          ? `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return Math.round(el.scrollLeft + el.scrollTop); })()`
          : 'Math.round(scrollX + scrollY)',
      );
    const tipsShown = () => page.evaluate<number>(`document.querySelectorAll('.chart-tip:not([hidden])').length`);
    const start = await at(scroller);
    const pageStart = await at();
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    // A moment for the touch's tip to be drawn.
    await Bun.sleep(50);
    const shown = await tipsShown();
    for (let step = 1; step <= 10; step++) {
      await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (step * dx) / 10, y: from.y + (step * dy) / 10 }] });
      await Bun.sleep(16);
    }
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await Bun.sleep(400);
    const moved = Math.abs((await at(scroller)) - start);
    const pageMoved = scroller ? Math.abs((await at()) - pageStart) : 0;
    const tips = await tipsShown();
    const what = scroller ?? 'page';
    lines.push(`${name.padEnd(30)} ${what} scrolled ${moved} px${scroller ? ` (page ${pageMoved} px)` : ''}, tip at touch ${shown ? 'shown' : 'none'}, ${tips} tips left`);
    if (!shown) failures.push(`${name}: no tip showed when the finger touched down`);
    if (moved <= 0) failures.push(`${name}: ${scroller ? `${scroller} does not scroll` : 'the page does not scroll'}`);
    if (pageMoved > 0) failures.push(`${name}: the page scrolls too`);
    if (tips > 0) failures.push(`${name}: ${tips} chart tips stay after the scroll`);
  };
  /** What has focus: a name for it, and whether it is in the open dialog (the dialog itself or a control in it). */
  const focused = () =>
    page.evaluate<{ name: string; inside: boolean }>(`(() => {
      const el = document.activeElement;
      return { name: el.getAttribute('aria-label') || el.id || el.textContent.slice(0, 30) || el.tagName, inside: !!el.closest('[role="dialog"]') };
    })()`);
  /**
   * Fails unless, in a dialog just opened, Shift+Tab as the first key goes to its last control, Tab
   * from there to its first, its X (Close), and Escape closes it.
   */
  const keysStayInside = async (name: string) => {
    await press('Tab', 9, SHIFT);
    const last = await focused();
    await press('Tab', 9);
    const first = await focused();
    await press('Escape', 27);
    const closed = await page.evaluate<boolean>(`!document.querySelector('.sheet')`);
    lines.push(`${`${name} keys`.padEnd(30)} Shift+Tab to "${last.name}", Tab past it to "${first.name}", Escape ${closed ? 'closes' : 'does not close'} it`);
    if (!last.inside || last.name === 'Close') failures.push(`${name}: Shift+Tab as the first key goes to "${last.name}", not the dialog's last control`);
    if (!first.inside || first.name !== 'Close') failures.push(`${name}: Tab past the last control goes to "${first.name}", not the dialog's X`);
    if (!closed) failures.push(`${name}: Escape does not close it`);
  };
  const shot = (name: string) => measure(page, `${current}-${name}`, ROWS[current], asked);
  /** Saves what the window shows; a whole-page capture would draw the page past an open dialog's backdrop. */
  const windowShot = async (name: string) => {
    if (!shots) return;
    const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  /**
   * Fails unless every action button in the page (Settings) is one height, the muscle-move row's too
   * (opened by pressing the first name's pill), and a form's buttons sit side by side; and, when a
   * source's dialog is open, its buttons but its X are one height too, compact: shorter than 44 px.
   * Muscle pills and tags are toggle chips, not action buttons.
   */
  const sameButtons = async (name: string) => {
    const r = await page.evaluate<{ heights: Record<string, string[]>; dialog: Record<string, string[]>; stacked: string[] }>(`(async () => {
      const dialogOpen = !!document.querySelector('.sheet');
      const pill = dialogOpen ? null : document.querySelector('main .muscle-pill');
      pill?.click();
      await new Promise((ok) => setTimeout(ok, 100));
      const byHeight = (selector) => {
        const heights = {};
        for (const b of document.querySelectorAll(selector)) {
          const r = b.getBoundingClientRect();
          if (r.width === 0) continue;
          (heights[Math.round(r.height)] ??= []).push(b.getAttribute('aria-label') || b.textContent.trim().slice(0, 20));
        }
        return heights;
      };
      const heights = byHeight('main :is(button, .button):not(.muscle-pill, .muscle-tag, .sheet *)');
      const dialog = byHeight('.sheet :is(button, .button):not(.sheet-close)');
      const stacked = [...document.querySelectorAll('main .form-actions')].flatMap((row) => {
        const tops = [...row.querySelectorAll('button, .button')].map((b) => Math.round(b.getBoundingClientRect().top));
        return new Set(tops).size > 1 ? [[...row.querySelectorAll('button, .button')].map((b) => b.textContent).join(' and ')] : [];
      });
      pill?.click();
      return { heights, dialog, stacked };
    })()`);
    const sizes = Object.entries(r.heights).map(([h, names]) => `${h} px (${names.length})`);
    const dialogSizes = Object.entries(r.dialog).map(([h, names]) => `${h} px (${names.join(', ')})`);
    lines.push(`${`${name} buttons`.padEnd(30)} ${sizes.join(', ')}${dialogSizes.length ? `; in the dialog ${dialogSizes.join(', ')}` : ''}`);
    if (sizes.length > 1)
      failures.push(`${name}: its buttons are ${Object.entries(r.heights).map(([h, names]) => `${h} px (${names.slice(0, 4).join(', ')})`).join(', ')} tall, not one height`);
    if (dialogSizes.length > 1) failures.push(`${name}: the dialog's buttons are ${dialogSizes.join(', ')} tall, not one height`);
    if (Object.keys(r.dialog).some((h) => Number(h) >= 44)) failures.push(`${name}: the dialog's buttons are ${dialogSizes.join(', ')} tall, not compact`);
    for (const row of r.stacked) failures.push(`${name}: ${row} do not sit side by side`);
  };
  /** Fails unless the heatmap shows its newest week: scrolled to its right end, or not scrolling at all. */
  const newestWeek = async (name: string) => {
    // A moment for a resize to reach the heatmap's scroller.
    await Bun.sleep(100);
    const s = await page.evaluate<{ left: number; width: number; scrollWidth: number }>(`(() => {
      const el = document.querySelector('.heatmap-scroll');
      return { left: Math.round(el.scrollLeft), width: el.clientWidth, scrollWidth: el.scrollWidth };
    })()`);
    lines.push(`${`${name} heatmap`.padEnd(30)} scrolled ${s.left} of ${s.scrollWidth - s.width} (${s.width} of ${s.scrollWidth} px shown)`);
    if (s.left + s.width < s.scrollWidth - 1) failures.push(`${name}: the heatmap's newest week is cut off (scrolled ${s.left} of ${s.scrollWidth - s.width})`);
  };

  /**
   * Fails unless the top bar's logo has loaded, is square, as tall as the title and subtitle together
   * and left of them, with Settings right of them; the open page's date filter ends at the content's
   * right edge, on the tabs' row on a
   * computer and under them on a phone (or is absent where nothing follows it), the page's filters
   * starting directly under the tabs there; Cardio's type filter and Strength's region filter come before it, on its left on a
   * computer and above it on a phone, and are on no other page; every card's
   * title sits TITLE_AT from its card's corner (a card inside another, a phone's inline progression, is
   * part of that one); and the totals beside the heatmap have no label or heading over them.
   */
  const frame = async (name: string, mobile: boolean) => {
    const r = await page.evaluate<{
      row: number;
      tabs: { top: number; bottom: number };
      right: number;
      filters: { top: number } | null;
      types: { top: number; bottom: number; right: number } | null;
      filter: { top: number; bottom: number; left: number; right: number } | null;
      titles: { card: string; x: number; y: number }[];
      sideLabel: boolean;
      logo: { top: number; bottom: number; left: number; right: number; loaded: boolean };
      title: { top: number; left: number };
      subtitle: number;
      settings: number;
      brand: number;
    }>(`(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
      const boxOf = (selector) => { const el = document.querySelector(selector); return el && box(el); };
      return {
        row: box(document.querySelector('.tabs-row')).bottom - box(document.querySelector('.tabs-row')).top,
        tabs: box(document.querySelector('.tabs')),
        right: box(document.querySelector('.tabs-row')).right,
        filters: boxOf('.page-filters'),
        types: boxOf('.page-filters > .segmented:not(.date-filter)'),
        filter: boxOf('.date-filter'),
        titles: [...document.querySelectorAll('main .card:not(.card .card)')].flatMap((card) => {
          const title = card.querySelector('h2.label');
          if (!title) return [];
          const [c, t] = [card.getBoundingClientRect(), title.getBoundingClientRect()];
          return [{ card: title.textContent, x: Math.round(t.left - c.left), y: Math.round(t.top - c.top) }];
        }),
        sideLabel: !!document.querySelector('.heatmap-side > .label, .heatmap-side > :is(h1, h2, h3, h4, h5, h6), .heatmap-side > * > .label'),
        logo: (() => { const img = document.querySelector('.topbar .brand-logo'); return { ...box(img), loaded: img.complete && img.naturalWidth > 0 }; })(),
        title: box(document.querySelector('.topbar h1')),
        subtitle: box(document.querySelector('.topbar .label')).bottom,
        settings: box(document.querySelector('.topbar .settings-link')).left,
        brand: box(document.querySelector('.topbar .brand')).right,
      };
    })()`);
    lines.push(`${`${name} frame`.padEnd(30)} tab row ${Math.round(r.row)}, filter ${r.filter ? `ends at ${Math.round(r.filter.right)} of ${Math.round(r.right)}` : 'none'}, ${r.titles.length} titles`);
    for (const t of r.titles)
      if (Math.abs(t.x - TITLE_AT) > 1 || Math.abs(t.y - TITLE_AT) > 1) failures.push(`${name}: the title "${t.card}" is at ${t.x},${t.y} in its card, not ${TITLE_AT},${TITLE_AT}`);
    if (r.titles.length === 0) failures.push(`${name}: no card has a title, so where they sit is not checked`);
    if (r.sideLabel) failures.push(`${name}: the totals beside the heatmap have a label over them`);
    if (!mobile && r.row > TABS_ROW) failures.push(`${name}: the tab row is ${r.row} px tall`);
    const both = r.subtitle - r.title.top;
    const logo = { width: r.logo.right - r.logo.left, height: r.logo.bottom - r.logo.top };
    if (!r.logo.loaded) failures.push(`${name}: the logo in the top bar did not load`);
    if (Math.abs(logo.height - both) > 1) failures.push(`${name}: the logo is ${logo.height} px tall, not the title and subtitle's ${both}`);
    if (Math.abs(logo.width - logo.height) > 1) failures.push(`${name}: the logo is ${logo.width} by ${logo.height} px, not square`);
    if (r.logo.right > r.title.left) failures.push(`${name}: the logo is not left of the title`);
    if (r.settings < r.brand) failures.push(`${name}: the settings link is not right of the logo, title and subtitle`);
    if (!FILTERED.includes(current)) {
      if (r.filter) failures.push(`${name}: has a date filter and nothing that follows it`);
      return;
    }
    if (!r.filter) {
      failures.push(`${name}: has no date filter`);
      return;
    }
    if (Math.abs(r.filter.right - r.right) > 1) failures.push(`${name}: the date filter ends at ${r.filter.right}, not at the content's right edge ${r.right}`);
    const beside = r.filter.top < r.tabs.bottom && r.filter.bottom > r.tabs.top;
    if (beside === mobile) failures.push(`${name}: the date filter is ${beside ? 'beside' : 'under'} the tabs`);
    const under = (r.filters ?? r.filter).top - r.tabs.bottom;
    if (mobile && under > 16) failures.push(`${name}: the page's filters are ${under} px under the tabs`);
    // Cardio's type filter and Strength's region filter.
    if ((current === 'cardio' || current === 'strength') !== (r.types !== null)) failures.push(`${name}: has ${r.types ? 'a' : 'no'} page filter`);
    if (r.types && (mobile ? r.types.bottom > r.filter.top : r.types.right > r.filter.left || r.types.top !== r.filter.top))
      failures.push(`${name}: the page filter is not ${mobile ? 'above' : 'left of'} the date filter`);
  };
  /** Fails unless every trend and line chart shown has date labels that keep apart and stay in its drawing, now and at All time. */
  const dateLabels = async (name: string) => {
    for (const range of ['', 'All time']) {
      if (range) {
        await page.evaluate(rangeButton(range));
        await Bun.sleep(300);
        await until(page, `${name} at ${range}`, NOT_BUSY);
      }
      const charts = await page.evaluate<{ chart: string; box: [number, number, number]; labels: { text: string; from: number; to: number; bottom: number }[] }[]>(`(() =>
        [...document.querySelectorAll('.trend-chart, .cardio-chart, .movement-chart')].map((svg) => {
          const b = svg.getBoundingClientRect();
          return {
            chart: svg.getAttribute('aria-label'),
            box: [b.left, b.right, b.bottom],
            labels: [...svg.querySelectorAll('.axis-date')].map((t) => {
              const l = t.getBoundingClientRect();
              return { text: t.textContent, from: l.left, to: l.right, bottom: l.bottom };
            }),
          };
        }))()`);
      const at = `${name}${range && ` ${range}`}`;
      lines.push(`${`${at} dates`.padEnd(30)} ${charts.map((c) => c.labels.map((l) => l.text).join(' ')).join(' | ')}`);
      if (charts.length === 0) failures.push(`${at}: no chart, so its dates are not checked`);
      for (const { chart, box, labels } of charts) {
        if (labels.length === 0) failures.push(`${at}: "${chart}" has no dates`);
        for (const [i, l] of labels.entries()) {
          if (l.from < box[0] - 0.5 || l.to > box[1] + 0.5 || l.bottom > box[2] + 0.5) failures.push(`${at}: "${chart}" date ${l.text} leaves the drawing`);
          if (l.from < (labels[i - 1]?.to ?? Number.NEGATIVE_INFINITY)) failures.push(`${at}: "${chart}" dates ${labels[i - 1]?.text} and ${l.text} overlap`);
        }
      }
    }
  };

  const wheel = async (x: number, deltaY: number) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: 300, deltaX: 0, deltaY });
    // A moment for the scroll to run.
    await Bun.sleep(250);
  };
  /** Over the backdrop's edge and over the sheet, up and down, past the sheet's own ends; what `read` gave after each. */
  const wheelOverSheet = async (read: () => Promise<number>) => {
    const seen: number[] = [];
    for (const x of [20, 640]) {
      for (const deltaY of [-3000, -300, 3000, 300]) {
        await wheel(x, deltaY);
        seen.push(await read());
      }
    }
    return seen;
  };
  /**
   * What is wrong with where an open modal's box (left, top, right, bottom) sits across a window
   * `width` wide, or null: full width on a phone, else up to 960 px with at least 16 px either side.
   */
  const sheetAcross = ([left, , right]: readonly [number, number, number, number], width: number, mobile: boolean) => {
    if (mobile) return left === 0 && right === width ? null : `not full screen (${left} to ${right})`;
    const wide = Math.min(960, width - 32);
    return right - left === wide && left >= 16 && right <= width - 16 ? null : `${right - left} px wide from ${left}, not ${wide} px with 16 px either side`;
  };
  const closeSheet = async (name: string) => {
    await page.evaluate(`document.querySelector('.sheet-close').click()`);
    await until(page, `the ${name} sheet to close`, `!document.querySelector('.sheet')`);
  };

  /**
   * Fails unless the page, scrolled part way, stays exactly there while the dialog `opener` (an
   * expression for a button) opens is wheeled over, and once it closes, with focus back on that
   * button, and then scrolls again.
   */
  const lockedBehindSheet = async (name: string, opener: string) => {
    const scrollY = () => page.evaluate<number>('scrollY');
    const start = await page.evaluate<number>(`(() => {
      const el = ${opener};
      el.scrollIntoView({ block: 'center' });
      // Part way down, so a wheel either way would move it.
      if (scrollY < 40) scrollTo(0, 40);
      el.focus({ preventScroll: true });
      el.click();
      return scrollY;
    })()`);
    await until(page, `the ${name} sheet`, `!!document.querySelector('.sheet')`);
    const seen = await wheelOverSheet(scrollY);
    await closeSheet(name);
    const closed = await scrollY();
    const back = await page.evaluate<boolean>(`document.activeElement === ${opener}`);
    // In the page's margin, clear of any list that scrolls by itself.
    await wheel(4, -300);
    const after = await scrollY();
    lines.push(`${`${name} sheet`.padEnd(30)} page at ${start}, wheeled behind it ${[...new Set(seen)].join('/')}, closed ${closed}, then wheeled to ${after}`);
    if (start <= 0) failures.push(`${name}: the page does not scroll, so its lock behind the dialog is not checked`);
    if (seen.some((y) => y !== start)) failures.push(`${name}: the page scrolls behind the open dialog`);
    if (closed !== start) failures.push(`${name}: closing the dialog moves the page from ${start} to ${closed}`);
    if (!back) failures.push(`${name}: closing the dialog does not give focus back to what opened it`);
    if (after === closed) failures.push(`${name}: the page no longer scrolls once the dialog closes`);
  };

  /**
   * Fails unless the heatmap's weekday labels are inside its scroller's visible box as opened, scrolled
   * to the middle and back at the newest week, and unless the newest week's days are clear of them
   * and not cut off. Leaves the heatmap pinned at the newest week.
   */
  const labelsInView = async (name: string) => {
    for (const at of ['open', 'middle', 'newest'] as const) {
      if (at !== 'open') {
        await page.evaluate(`(() => {
          const el = document.querySelector('.heatmap-scroll');
          el.scrollLeft = ${at === 'middle' ? '(el.scrollWidth - el.clientWidth) / 2' : 'el.scrollWidth'};
        })()`);
        await Bun.sleep(100);
      }
      const r = await page.evaluate<{ left: number; right: number; label: [number, number]; column: number; newest: [number, number][] }>(`(() => {
        const el = document.querySelector('.heatmap-scroll');
        const left = el.getBoundingClientRect().left + el.clientLeft;
        const label = document.querySelector('.day-label').getBoundingClientRect();
        const weeks = document.querySelectorAll('.heatmap-week');
        const newest = [...weeks[weeks.length - 1].querySelectorAll('button.day')].map((d) => {
          const b = d.getBoundingClientRect();
          return [b.left, b.right];
        });
        return { left, right: left + el.clientWidth, label: [label.left, label.right], column: document.querySelector('.heatmap-labels').getBoundingClientRect().right, newest };
      })()`);
      const x = (n: number) => Math.round(n - r.left);
      lines.push(`${`${name} labels ${at}`.padEnd(30)} at x ${x(r.label[0])}-${x(r.label[1])} of 0-${x(r.right)}`);
      if (r.label[0] < r.left - 0.5 || r.label[1] > r.right + 0.5) failures.push(`${name}: the heatmap's weekday labels are out of view (${at})`);
      if (at !== 'newest') continue;
      if (r.newest.some(([l]) => l < r.column)) failures.push(`${name}: the heatmap's newest week is under its weekday labels`);
      if (r.newest.some(([, rt]) => rt > r.right + 0.5)) failures.push(`${name}: the heatmap's newest week is cut off at the right`);
    }
  };
  /** Fails unless a heatmap day moved to with ArrowLeft, far enough back to scroll, lands clear of the labels. */
  const arrowClearOfLabels = async (name: string) => {
    await focus('button.day[tabindex="0"]');
    for (let i = 0; i < 25; i++) await press('ArrowLeft', 37);
    const r = await page.evaluate<{ day: number; column: number; scrolled: number; max: number }>(`(() => {
      const el = document.querySelector('.heatmap-scroll');
      return {
        day: document.activeElement.getBoundingClientRect().left,
        column: document.querySelector('.heatmap-labels').getBoundingClientRect().right,
        scrolled: el.scrollLeft,
        max: el.scrollWidth - el.clientWidth,
      };
    })()`);
    lines.push(`${`${name} ArrowLeft x25`.padEnd(30)} day at x ${Math.round(r.day)}, labels end at ${Math.round(r.column)}, scrolled ${Math.round(r.scrolled)} of ${r.max}`);
    if (r.scrolled >= r.max - 1) failures.push(`${name}: 25 weeks back with ArrowLeft did not scroll the heatmap`);
    else if (r.day < r.column) failures.push(`${name}: a heatmap day moved to with ArrowLeft is under the weekday labels`);
    await page.evaluate(`(() => {
      document.activeElement.blur();
      const el = document.querySelector('.heatmap-scroll');
      el.scrollLeft = el.scrollWidth;
    })()`);
    await Bun.sleep(100);
  };

  console.log(`Every page on the fit fixtures, server time ${NOW.toISOString()}`);
  const lines: string[] = [];
  const failures: string[] = [];
  const report = (name: string, m: Measure, check: 'height' | 'width' | null) => {
    const rows = Object.entries(m.rows).map(([k, v]) => `${k} ${v}`).join(', ');
    lines.push(`${name.padEnd(30)} viewport ${m.width}x${m.height}  scroll ${m.scrollWidth}x${m.scrollHeight}  (${rows})`);
    if (check === 'height' && m.scrollHeight > m.height) failures.push(`${name}: scrolls down by ${m.scrollHeight - m.height} px`);
    if (m.scrollWidth > m.width) failures.push(`${name}: scrolls sideways by ${m.scrollWidth - m.width} px`);
    for (const chart of m.letterboxed) failures.push(`${name}: chart drawn narrower or wider than its box (${chart})`);
  };

  // Settings as the page stands: every source and measure row there, every card its column cuts short
  // scrolling inside itself, and (`squeezed`, in the smallest window) the Sources card doing so.
  const settingsCards = async (name: string, squeezed: boolean) => {
    const r = await page.evaluate<{ sources: number; sourceRows: number; measures: number; measureRows: number; clipped: string[]; sourcesOver: number }>(`(async () => {
      const count = async (url) => (await (await fetch(url)).json()).length;
      const over = (el) => el.scrollHeight - el.clientHeight;
      const cards = [...document.querySelectorAll('.settings-column > *')];
      const sources = document.querySelector('.sources').closest('.settings-column > *');
      return {
        sources: await count('/api/sources'),
        sourceRows: document.querySelectorAll('.sources > li').length,
        measures: await count('/api/measure-sources'),
        measureRows: document.querySelectorAll('.rankings > li').length,
        clipped: cards.filter((c) => over(c) > 1 && !['auto', 'scroll'].includes(getComputedStyle(c).overflowY))
          .map((c) => c.querySelector('h2')?.textContent ?? c.className),
        sourcesOver: Math.round(over(sources)),
      };
    })()`);
    lines.push(`${''.padEnd(30)} ${r.sourceRows}/${r.sources} source rows, ${r.measureRows}/${r.measures} measure rows, Sources scrolls ${r.sourcesOver} px inside itself`);
    if (r.sources === 0 || r.sourceRows !== r.sources) failures.push(`${name}: ${r.sourceRows} of ${r.sources} source rows show`);
    if (r.measures === 0 || r.measureRows !== r.measures) failures.push(`${name}: ${r.measureRows} of ${r.measures} measure rows show`);
    for (const card of r.clipped) failures.push(`${name}: the ${card} card is cut short and does not scroll`);
    if (squeezed && r.sourcesOver <= 1) failures.push(`${name}: the Sources card does not scroll inside itself, so the squeeze is not checked`);
  };

  // One screen for All and the first type, on the first metric and on Pace, without and with a VO2 max
  // figure. A blank page before each, as the address alone does not load the page again and would keep the type.
  const chooseType = async () => {
    const type = await page.evaluate<string>(`(() => {
      const b = document.querySelectorAll('[aria-label="Workout type"] button')[1];
      b.click();
      return b.textContent;
    })()`);
    await until(page, `the ${type} filter`, `${LOADED.cardio} && document.querySelectorAll('[aria-label="Workout type"] button')[1].getAttribute('aria-pressed') === 'true'`);
    return type;
  };
  for (const [base, vo2] of [[cardioUrl, false], [vo2Url, true]] as const) {
    for (const typed of [false, true]) {
      for (const pace of [false, true]) {
        await page.send('Page.navigate', { url: 'about:blank' });
        await open('cardio', ONE_SCREEN.width, ONE_SCREEN.height, false, base);
        const type = typed ? await chooseType() : 'All';
        if (pace) {
          await page.evaluate(`[...document.querySelectorAll('[aria-label="Metric"] button')].find((b) => b.textContent === 'Pace').click()`);
          await until(page, 'the Pace note', `document.querySelector('section[aria-label="Fitness trend"] .note')?.textContent.includes('lower is faster')`);
        }
        const state = `${vo2 ? 'VO2 max, ' : ''}${type}, ${pace ? 'Pace' : 'Per heartbeat'}`;
        report(`Cardio 1440x900 ${state}`, await shot(`1440x900-${state.replaceAll(', ', '-').replaceAll(' ', '')}`), 'height');
        if (vo2 && !(await page.evaluate<boolean>(`!!document.querySelector('[aria-label="VO2 max"]')`)))
          failures.push(`Cardio 1440x900 ${state}: has no VO2 max figure, so the page with one is not checked`);
      }
    }
  }

  // The tip and the keyboard on the fixture without VO2 max: All on the first metric, then the first type.
  await page.send('Page.navigate', { url: 'about:blank' });
  await open('cardio', ONE_SCREEN.width, ONE_SCREEN.height, false);
  const trend = await page.evaluate<{ lines: number }>(`(() => {
    const card = document.querySelector('section[aria-label="Fitness trend"]');
    return { lines: card.querySelectorAll('svg.trend-chart path.line').length };
  })()`);
  lines.push(`Cardio 1440x900 fitness trend: ${trend.lines} lines`);
  if (trend.lines < 2) failures.push(`Cardio 1440x900: the fitness trend has ${trend.lines} lines, so its tip's colour key is not checked`);
  // Focused, its tip names each line that day by the line's colour: a row with a dot for each ring.
  await focus('section[aria-label="Fitness trend"] svg.trend-chart');
  const key = await page.evaluate<{ rows: number; dots: number; plain: number; rings: number }>(`(() => {
    const box = document.querySelector('section[aria-label="Fitness trend"] .chart-box');
    const tip = box.querySelector(':scope > .chart-tip');
    return {
      rows: tip.querySelectorAll(':scope > .chart-tip-row').length,
      dots: tip.querySelectorAll(':scope > .chart-tip-row > .series-dot').length,
      plain: tip.querySelectorAll(':scope > span:not(.chart-tip-title):not(.chart-tip-row)').length,
      rings: box.querySelectorAll('.chart-guide circle').length,
    };
  })()`);
  lines.push(`Cardio fitness trend tip: ${key.rows} rows, ${key.dots} dots, ${key.plain} plain, ${key.rings} rings`);
  if (key.rows === 0 || key.dots !== key.rows || key.plain > 0 || key.rows !== key.rings)
    failures.push(`Cardio: the fitness trend's tip does not name each line that day by its colour (${key.rows} rows, ${key.dots} dots, ${key.plain} plain, ${key.rings} lines)`);
  await page.evaluate('document.activeElement.blur()');
  await chooseType();

  // The keyboard: a focused trend chart shows its newest day and the arrow keys move along it; a
  // focused week of the effort chart shows that week.
  await focus('svg.trend-chart');
  const newest = await tipBy('svg.trend-chart');
  await press('ArrowLeft', 37);
  const before = await tipBy('svg.trend-chart');
  lines.push(`Cardio keyboard on the fitness trend: "${newest}", then ArrowLeft "${before}"`);
  if (!newest) failures.push('Cardio: focusing the fitness trend shows no values');
  if (!before || before === newest) failures.push('Cardio: ArrowLeft on the fitness trend does not move to another day');
  await focus('.week-target');
  const week = await tipBy('.week-target');
  lines.push(`Cardio keyboard on a week of the effort chart: ${week ? `"${week}"` : 'no tip'}`);
  if (!week) failures.push('Cardio: focusing a week of the effort chart shows no values');

  // A blank page first, as the address alone does not load the page again and would keep the type.
  await page.send('Page.navigate', { url: 'about:blank' });
  await open('cardio', 390, 844, true);
  report('Cardio 390x844 phone', await shot('390x844-phone'), 'width');

  // On a phone, a swipe from the fitness trend scrolls and leaves no tip; then a tap near the start of it shows that
  // day, not the newest (which focus alone would show), and the tip stays once the finger lifts.
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const onTrend = () =>
    page.evaluate<{ x: number; y: number }>(`(() => {
      const svg = document.querySelector('svg.trend-chart');
      svg.scrollIntoView({ block: 'center' });
      const r = svg.getBoundingClientRect();
      return { x: r.left + r.width * 0.1, y: r.top + r.height / 2 };
    })()`);
  await swipe('Cardio 390x844 swipe', await onTrend(), { dy: -200 });
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await onTrend()] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await Bun.sleep(300);
  const tapped = await tipBy('svg.trend-chart');
  await press('End', 35);
  const last = await tipBy('svg.trend-chart');
  lines.push(`Cardio tap on the fitness trend: ${tapped ? `"${tapped}"` : 'no tip'} (newest "${last}")`);
  if (!tapped) failures.push('Cardio: tapping the fitness trend shows no values once the finger lifts');
  else if (tapped === last) failures.push('Cardio: tapping the start of the fitness trend shows the newest day, not the tapped one');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // For the record, not checked: a smaller computer screen scrolls down, a bigger one grows.
  await open('cardio', 1280, 720, false);
  report('Cardio 1280x720 (info)', await shot('1280x720'), null);
  await open('cardio', 1920, 1080, false);
  report('Cardio 1920x1080 (info)', await shot('1920x1080'), null);

  await open('overview', ONE_SCREEN.width, ONE_SCREEN.height, false);
  report('Overview 1440x900', await shot('1440x900'), 'height');
  // Muscle load: no note under its title; beside the figures, its three groups share the body's height.
  const groups = await page.evaluate<{ note: boolean; beside: boolean; body: [number, number]; share: number; groups: { top: number; bottom: number; need: number }[] }>(`(() => {
    const card = document.querySelector('.muscles');
    const body = card.querySelector('.muscle-body').getBoundingClientRect();
    const levels = card.querySelector('.muscle-levels');
    const gap = parseFloat(getComputedStyle(levels).rowGap) || 0;
    const groups = [...levels.querySelectorAll(':scope > .muscle-level')].map((el) => {
      const r = el.getBoundingClientRect();
      const need = el.lastElementChild.getBoundingClientRect().bottom - el.firstElementChild.getBoundingClientRect().top;
      return { top: r.top, bottom: r.bottom, need };
    });
    return {
      note: !!card.querySelector(':scope > h2.label + p.note'),
      beside: levels.getBoundingClientRect().left >= card.querySelector('.muscle-figures').getBoundingClientRect().right,
      body: [body.top, body.bottom],
      share: (body.height - gap * (groups.length - 1)) / groups.length,
      groups,
    };
  })()`);
  lines.push(`Overview 1440x900 muscle groups: ${groups.beside ? 'beside' : 'under'} the figures, ${groups.groups.map((g) => Math.round(g.bottom - g.top)).join('/')} px of ${Math.round(groups.body[1] - groups.body[0])}`);
  if (groups.note) failures.push('Overview 1440x900: the muscle load card has a note under its title');
  if (!groups.beside) failures.push('Overview 1440x900: the muscle groups are not beside the figures, so their height is not checked');
  else {
    const [first, last] = [groups.groups[0], groups.groups.at(-1)];
    if (groups.groups.length !== 3 || !first || !last || Math.abs(first.top - groups.body[0]) > 2 || Math.abs(last.bottom - groups.body[1]) > 2)
      failures.push("Overview 1440x900: the muscle groups do not span the card's body");
    // Equal parts, unless a group's tags need more than its part.
    else if (groups.groups.every((g) => g.need <= groups.share + 1) && groups.groups.some((g) => Math.abs(g.bottom - g.top - groups.share) > 2))
      failures.push(`Overview 1440x900: the muscle groups do not share the card's height (${groups.groups.map((g) => Math.round(g.bottom - g.top)).join('/')} px)`);
  }
  const wide = await page.evaluate<number>(`(() => { const el = document.querySelector('.heatmap-scroll'); return el.scrollWidth - el.clientWidth; })()`);
  if (wide > 0) failures.push(`Overview 1440x900: the heatmap scrolls sideways by ${wide} px`);
  // A window narrowed (or a phone turned) after the Overview loaded still shows the newest week.
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await newestWeek('Overview 1440x900 then 390x844');
  await page.send('Emulation.setDeviceMetricsOverride', { width: ONE_SCREEN.width, height: ONE_SCREEN.height, deviceScaleFactor: 1, mobile: false });
  await Bun.sleep(100);
  const months = await page.evaluate<string[]>(`[...document.querySelectorAll('.heatmap-month')].map((m) => m.textContent)`);
  if (!months.includes('Jan')) failures.push(`Overview: the heatmap's months have no Jan (${months.filter(Boolean).join(' ')})`);
  await focus('button.day[tabindex="0"]');
  const day = await tipBy('button.day[tabindex="0"]');
  lines.push(`Overview keyboard on a heatmap day: ${day ? `"${day}"` : 'no tip'}`);
  if (!day) failures.push('Overview: focusing a heatmap day shows no values');
  await page.evaluate('document.activeElement.blur()');

  // Hovering the cardio chart shows the values of the week under the pointer.
  const centre = await page.evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('svg.cardio-chart').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...centre });
  await Bun.sleep(100);
  const tip = await page.evaluate<string>(`(() => {
    const tip = document.querySelector('.cardio .chart-tip');
    return tip && !tip.hidden && tip.getBoundingClientRect().width > 0 ? tip.textContent : '';
  })()`);
  lines.push(`Overview hover on the cardio chart: ${tip ? `"${tip}"` : 'no tip'}`);
  if (!tip) failures.push('Overview: hovering the cardio chart shows no values');
  if (shots) {
    // The viewport only: a full-page capture resizes the page, and the pointer leaves the chart.
    const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, 'overview-1440x900-hover.png'), Buffer.from(data, 'base64'));
  }

  await open('overview', LARGE_SCREEN.width, LARGE_SCREEN.height, false);
  const large = await shot(`${LARGE_SCREEN.width}x${LARGE_SCREEN.height}`);
  report(`Overview ${LARGE_SCREEN.width}x${LARGE_SCREEN.height}`, large, 'height');
  if (large.mainWidth !== large.width) failures.push(`Overview at ${large.width}x${large.height}: the page is ${large.mainWidth} px wide`);
  if (large.height - large.pairBottom > EMPTY_BOTTOM)
    failures.push(`Overview at ${large.width}x${large.height}: ${large.height - large.pairBottom} px empty under the last row`);
  // The body as drawn against the height open to the figures: its svg's own box can be taller than the
  // drawing, which the viewBox keeps in shape, or shorter than the room the card has for it.
  const figure = await page.evaluate<{ drawn: number; room: number; card: number; under: number }>(`(() => {
    const card = document.querySelector('.muscles').getBoundingClientRect();
    const svg = document.querySelector('.muscles .muscle-figure');
    const room = document.querySelector('.muscles .muscle-figures').getBoundingClientRect();
    const drawn = svg.viewBox.baseVal.height * svg.getScreenCTM().d;
    const lowest = Math.max(room.top + drawn, document.querySelector('.muscle-levels').getBoundingClientRect().bottom);
    return { drawn: Math.round(drawn), room: Math.round(room.height), card: Math.round(card.height), under: Math.round(card.bottom - lowest) };
  })()`);
  lines.push(`Overview ${large.width}x${large.height} muscle figures: ${figure.drawn} px drawn of ${figure.room} px open to them, card ${figure.card}, ${figure.under} px under its content`);
  if (figure.room - figure.drawn > EMPTY_BOTTOM)
    failures.push(`Overview at ${large.width}x${large.height}: ${figure.room - figure.drawn} px empty under the muscle figures`);
  if (figure.under > EMPTY_BOTTOM)
    failures.push(`Overview at ${large.width}x${large.height}: ${figure.under} px empty at the bottom of the muscle card`);

  await open('overview', 390, 844, true);
  report('Overview 390x844 phone', await shot('390x844-phone'), 'width');
  await newestWeek('Overview 390x844 phone');
  await labelsInView('Overview 390x844 phone');
  await arrowClearOfLabels('Overview 390x844 phone');
  await page.send('Page.reload');
  await Bun.sleep(100);
  await until(page, 'the overview page after a reload', LOADED.overview);
  await newestWeek('Overview 390x844 reloaded');
  // A swipe from a day with workouts scrolls the page (up) or the heatmap's grid (sideways, back from
  // its newest week) and leaves no tip.
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const onDay = () =>
    page.evaluate<{ x: number; y: number }>(`(() => {
      const scroller = document.querySelector('.heatmap-scroll');
      scroller.scrollIntoView({ block: 'center' });
      const box = scroller.getBoundingClientRect();
      const left = document.querySelector('.heatmap-labels').getBoundingClientRect().right;
      const days = [...scroller.querySelectorAll('button.day:not(.l0)')].map((d) => d.getBoundingClientRect())
        .filter((r) => r.left >= left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom);
      const r = days.find((r) => r.right <= box.right - 60) ?? days[0];
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  await swipe('Overview 390x844 heatmap swipe up', await onDay(), { dy: -200 });
  await swipe('Overview 390x844 heatmap swipe sideways', await onDay(), { dx: 120 }, '.heatmap-scroll');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await open('overview', 800, 1100, false);
  report('Overview 800x1100', await shot('800x1100'), 'width');
  await newestWeek('Overview 800x1100');
  await labelsInView('Overview 800x1100');

  // The pages one part fills: the whole window on a computer, their long list cut by its card and
  // scrolling there; everything at full length on a phone.
  for (const { view, label, fills, last, lists, fixture, rows, sizes = [] } of FILLED) {
    const bare = fixture === 'bare';
    const windows: (readonly [number, number, boolean])[] = [
      [ONE_SCREEN.width, ONE_SCREEN.height, false],
      [LARGE_SCREEN.width, LARGE_SCREEN.height, false],
      ...sizes.map(([w, h]) => [w, h, false] as const),
      [390, 844, true],
    ];
    for (const [width, height, mobile] of windows) {
      const size = `${width}x${height}`;
      const name = `${label} ${size}`;
      await open(view, width, height, mobile, fixture && { bare: bareUrl, vo2: vo2Url, unscored: unscoredUrl, long: longUrl }[fixture]);
      const m = await shot(`${size}-${fixture ?? 'full'}`);
      report(name, m, mobile ? 'width' : 'height');
      const r = await page.evaluate<{ width: number; bottom: number; under: number; cut: number[]; inner: number; optional: number; scores: number; rowsGap: number | null; readings: number }>(`(() => {
        const part = document.querySelector(${JSON.stringify(fills)}).getBoundingClientRect();
        const over = (el) => el.scrollHeight - el.clientHeight;
        return {
          width: Math.round(part.width),
          bottom: Math.round(Math.min(...[...document.querySelectorAll(${JSON.stringify(last)})].map((el) => el.getBoundingClientRect().bottom)) + scrollY),
          under: Math.round(Math.max(0, ...[...document.querySelectorAll('main .card')].filter((card) => card.querySelector('.chart-box')).map((card) =>
            card.getBoundingClientRect().bottom - Math.max(...[...card.querySelectorAll('.chart-box')].map((box) => box.getBoundingClientRect().bottom))))),
          cut: ${JSON.stringify(lists)}.map((sel) => over(document.querySelector(sel))),
          inner: [...document.querySelectorAll('.fill-scroll')].filter((el) => over(el) > 1).length,
          optional: document.querySelectorAll('[aria-label="Cardio effort"], [aria-label="Body signals"]').length,
          scores: document.querySelectorAll('[aria-label="Strength score"]').length,
          rowsGap: (() => {
            const rows = ${JSON.stringify(rows ?? null)};
            const list = rows && document.querySelector(rows.list);
            const row = list && [...list.querySelectorAll(rows.row)].at(-1);
            if (!row || over(list) > 1) return null;
            return Math.round(list.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom);
          })(),
          readings: [...document.querySelectorAll('.body-card')].filter((c) => c.querySelector('.body-figures .note') || /\\d+ readings? ·/.test(c.textContent)).length,
        };
      })()`);
      lines.push(`${''.padEnd(30)} content ${r.width} wide, ends at ${r.bottom}, ${r.under} px under a chart at most, lists hide ${r.cut.join('/') || '-'} px, ${r.inner} scrolling inside${r.rowsGap === null ? '' : `, ${r.rowsGap} px under the last row of ${rows?.list}`}`);
      if (r.readings > 0) failures.push(`${name}: ${r.readings} cards have a line of their readings`);
      if (bare && r.optional > 0) failures.push(`${name}: has the effort or the body signals card, so the page without them is not checked`);
      if (view === 'strength' && (r.scores > 0) !== (fixture !== 'unscored')) failures.push(`${name}: the score card is ${r.scores ? 'there' : 'missing'}`);
      if (view === 'settings') await settingsCards(name, width === SETTINGS_SIZES[0][0] && height === SETTINGS_SIZES[0][1]);
      if (mobile) {
        if (r.inner > 0) failures.push(`${name}: ${r.inner} lists scroll inside their card on a phone`);
        continue;
      }
      if (m.mainWidth !== m.width) failures.push(`${name}: the page is ${m.mainWidth} px wide`);
      if (r.width !== m.width - FRAME_PADDING) failures.push(`${name}: the content is ${r.width} px wide`);
      if (m.height - r.bottom > EMPTY_BOTTOM) failures.push(`${name}: ${m.height - r.bottom} px empty under the last row`);
      if (r.under > EMPTY_BOTTOM) failures.push(`${name}: ${r.under} px empty under a card's chart`);
      if (r.rowsGap !== null && r.rowsGap > EMPTY_BOTTOM) failures.push(`${name}: ${r.rowsGap} px empty under the last row of ${rows?.list}`);
      if (height === ONE_SCREEN.height)
        for (const [i, list] of lists.entries()) if (!r.cut[i]) failures.push(`${name}: ${list} does not scroll inside its card`);
    }
  }

  // Strength's region filter: each region leaves only its muscles' rows and still fits, and the score
  // card keeps only the region's figure and line (all four under All).
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    const size = `${width}x${height}`;
    await open('strength', width, height, mobile);
    for (const [region, muscles] of [['Upper', 6], ['Lower', 4], ['Core', 2], ['All', 12]] as const) {
      const name = `Strength ${size} ${region}`;
      const button = `[...document.querySelectorAll('[aria-label="Body region"] button')].find((b) => b.textContent === '${region}')`;
      await page.evaluate(`${button}.click()`);
      await until(page, name, `${button}.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.muscle-list li').length === ${muscles} && ${NOT_BUSY}`);
      report(name, await shot(`${size}-${region.toLowerCase()}`), mobile ? 'width' : 'height');
      const r = await page.evaluate<{ figures: number; lines: number; movements: number }>(`(() => {
        const card = document.querySelector('[aria-label="Strength score"]');
        return {
          figures: card.querySelectorAll('.strength-tiles .kpi').length,
          lines: card.querySelectorAll('svg.trend-chart path.line').length,
          movements: document.querySelectorAll('.movement-rows > li').length,
        };
      })()`);
      lines.push(`${''.padEnd(30)} ${muscles} muscle rows, ${r.movements} movements, score card ${r.figures} figures and ${r.lines} lines`);
      const scores = region === 'All' ? 4 : 1;
      if (r.figures !== scores || r.lines !== scores) {
        failures.push(`${name}: the score card has ${r.figures} figures and ${r.lines} lines, not ${scores} and ${scores}`);
      }
    }
  }

  // Strength's muscle bars: hovering a top-row bar shows its tip whole, in view, above the list's
  // head; a key moves it; a tap on a phone shows it and a swipe from a bar leaves none.
  const topBar = `.muscle-list button.muscle-measure`;
  const tipBox = () =>
    page.evaluate<{ top: number; list: number; left: number; right: number; width: number }>(`(() => {
      const tip = document.querySelector('.muscle-list-box > .chart-tip').getBoundingClientRect();
      const list = document.querySelector('.muscle-list').getBoundingClientRect();
      return { top: Math.round(tip.top), list: Math.round(list.top), left: Math.round(tip.left), right: Math.round(tip.right), width: innerWidth };
    })()`);
  const barAt = (selector: string) =>
    page.evaluate<{ x: number; y: number }>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'nearest' });
      const r = el.querySelector('.strength-bar').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  for (const [width, height] of [[ONE_SCREEN.width, ONE_SCREEN.height], [LARGE_SCREEN.width, LARGE_SCREEN.height]] as const) {
    const name = `Strength ${width}x${height} muscle bar`;
    await open('strength', width, height, false);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await barAt(topBar)) });
    await Bun.sleep(100);
    const hovered = await tipBy(topBar);
    const box = await tipBox();
    if (shots) {
      const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `strength-${width}x${height}-bar-tip.png`), Buffer.from(data, 'base64'));
    }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await Bun.sleep(100);
    const left = await tipBy(topBar);
    await focus(`${topBar}[tabindex="0"]`);
    const focused = await tipBy(topBar);
    await press('ArrowDown', 40);
    const moved = await page.evaluate<string>(`document.activeElement.getAttribute('aria-label') ?? ''`);
    const movedTip = await tipBy(topBar);
    await page.evaluate('document.activeElement.blur()');
    lines.push(`${name.padEnd(30)} hover "${hovered}" (top ${box.top}, list ${box.list}), focus "${focused}", ArrowDown to "${moved}"`);
    if (!hovered) failures.push(`${name}: hovering a top-row bar shows no tip`);
    else if (box.top < 0 || box.left < 0 || box.right > box.width) failures.push(`${name}: a top-row bar's tip is out of the window`);
    if (left) failures.push(`${name}: the tip stays after the mouse leaves`);
    if (!focused) failures.push(`${name}: focusing a bar shows no tip`);
    if (!movedTip || movedTip === focused || !movedTip.startsWith(moved.split(':')[0] ?? '-')) failures.push(`${name}: ArrowDown does not move the tip to the next row's bar`);
  }
  {
    const name = 'Strength 390x844 muscle bar';
    await open('strength', 390, 844, true);
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const at = await barAt(topBar);
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await Bun.sleep(300);
    const tapped = await tipBy(topBar);
    const box = await tipBox();
    lines.push(`${name.padEnd(30)} tap "${tapped}"`);
    if (!tapped) failures.push(`${name}: tapping a bar shows no tip`);
    else if (box.left < 0 || box.right > box.width) failures.push(`${name}: the tip is out of the window sideways`);
    await page.evaluate('document.activeElement.blur()');
    await Bun.sleep(100);
    await swipe(`${name} swipe`, await barAt(`.muscle-list li:nth-child(4) button.muscle-measure`), { dy: -200 });
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }

  // Body: a card to a row, and one chosen day on all four charts.
  type BodyTip = { date: string; value: string; x: number };
  const bodyTips = () =>
    page.evaluate<BodyTip[]>(`[...document.querySelectorAll('.body-grid .chart-box')].map((box) => {
      const tip = box.querySelector('.chart-tip');
      const line = box.querySelector('.chart-guide line');
      const [date, value] = [...tip.children].map((s) => s.textContent);
      return { date: tip.hidden ? '' : date, value: tip.hidden ? '' : value, x: line ? Math.round(line.getBoundingClientRect().left) : -1 };
    })`);
  /** A point on the nth Body chart, `part` of the way across its plot (8 px in from its left, 36 from its right). */
  const onChart = (n: number, part: number) =>
    page.evaluate<{ x: number; y: number }>(`(() => {
      const svg = document.querySelectorAll('.body-grid svg.trend-chart')[${n}];
      svg.scrollIntoView({ block: 'nearest' });
      const r = svg.getBoundingClientRect();
      return { x: r.left + 8 + (r.width - 44) * ${part}, y: r.top + r.height / 2 };
    })()`);
  /** Fails unless all four charts show one date at one x; gives the date. */
  const sameDay = async (name: string) => {
    await Bun.sleep(150);
    const tips = await bodyTips();
    lines.push(`${name.padEnd(30)} ${tips.map((t) => `${t.date || 'no tip'} ${t.value} at ${t.x}`).join(' | ')}`);
    if (tips.length !== 4) failures.push(`${name}: ${tips.length} charts, not 4`);
    if (!tips[0]?.date || tips.some((t) => t.date !== tips[0]?.date || t.x !== tips[0]?.x)) failures.push(`${name}: the charts do not all show one date at one place`);
    return { date: tips[0]?.date ?? '', values: tips.map((t) => t.value) };
  };
  for (const { width, height } of [ONE_SCREEN, LARGE_SCREEN]) {
    const name = `Body ${width}x${height}`;
    await open('body', width, height, false);
    // A moment for the charts to take their measured size.
    await Bun.sleep(400);
    const cards = await page.evaluate<{ width: number; top: number; bottom: number; chart: number }[]>(`[...document.querySelectorAll('.body-grid > .card')].map((c) => {
      const r = c.getBoundingClientRect();
      return { width: Math.round(r.width), top: r.top, bottom: r.bottom, chart: Math.round(c.querySelector('.chart-box').getBoundingClientRect().height) };
    })`);
    lines.push(`${`${name} rows`.padEnd(30)} ${cards.map((c) => `${c.width} wide, chart ${c.chart} tall`).join(' | ')}`);
    if (cards.length !== 4 || cards.some((c, i) => c.width !== width - FRAME_PADDING || c.top < (cards[i - 1]?.bottom ?? 0)))
      failures.push(`${name}: its cards are not four full-width rows`);
    const move = async (at: { x: number; y: number }) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await move(await onChart(0, 0.25));
    const hovered = await sameDay(`${name} hover`);
    if (hovered.values.includes('No reading')) failures.push(`${name}: a day every measure was read says "No reading"`);
    // The fixture's one day with a weight alone, 30 back of the 60.
    await move(await onChart(0, 29 / 59));
    const gap = await sameDay(`${name} hover, weight alone`);
    if (gap.values[0] === 'No reading' || gap.values.slice(1).some((v) => v !== 'No reading')) failures.push(`${name}: a day with only a weight shows ${gap.values.join(', ')}`);
    if (shots) {
      const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `body-${width}x${height}-hover.png`), Buffer.from(data, 'base64'));
    }
    await move({ x: 4, y: 4 });
    await Bun.sleep(150);
    if ((await bodyTips()).some((t) => t.date)) failures.push(`${name}: a tip stays once the mouse leaves the charts`);
    // The second chart's day, not the newest, which its focus alone would choose.
    const dates: string[] = [];
    for (const [n, part] of [[0, 0.25], [2, 0.75]] as const) {
      const at = await onChart(n, part);
      await move(at);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      dates.push((await sameDay(`${name} click on chart ${n + 1}`)).date);
    }
    await press('End', 35);
    dates.push((await sameDay(`${name} End`)).date);
    if (new Set(dates).size !== 3) failures.push(`${name}: clicking one chart then another, then End, shows ${dates.join(', ')}`);
  }
  await open('body', 390, 844, true);
  await Bun.sleep(400);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await swipe('Body 390x844 swipe', await onChart(0, 0.25), { dy: -200 });
  const tappedDays: string[] = [];
  for (const [n, part] of [[0, 0.25], [1, 0.6]] as const) {
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await onChart(n, part)] });
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await Bun.sleep(300);
    tappedDays.push((await sameDay(`Body 390x844 tap on chart ${n + 1}`)).date);
  }
  if (shots) {
    const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, 'body-390x844-tap.png'), Buffer.from(data, 'base64'));
  }
  await press('End', 35);
  tappedDays.push((await sameDay('Body 390x844 End')).date);
  if (new Set(tappedDays).size !== 3) failures.push(`Body 390x844: tapping one chart then another, then End, shows ${tappedDays.join(', ')}`);
  // A sideways drag along a chart moves the tip and leaves it once the finger lifts, and a tap on a card
  // title clears it, as after a tap. Nothing has the focus to begin with, so the drag alone must give it.
  await page.evaluate(`document.activeElement?.blur()`);
  const from = await onChart(0, 0.25);
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  await Bun.sleep(50);
  const pressedOn = (await bodyTips())[0]?.date ?? '';
  for (let step = 1; step <= 10; step++) {
    await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + step * 12, y: from.y }] });
    await Bun.sleep(16);
  }
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await Bun.sleep(300);
  const dragged = await sameDay('Body 390x844 drag');
  if (!pressedOn || dragged.date === pressedOn) failures.push(`Body 390x844: a sideways drag does not move the tip (${pressedOn || 'no tip'} at the press, ${dragged.date} after)`);
  const title = await page.evaluate<{ x: number; y: number }>(`(() => {
    const h = document.querySelector('.body-grid > .card .card-head h2');
    h.scrollIntoView({ block: 'nearest' });
    const r = h.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [title] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await Bun.sleep(300);
  const afterTitle = await bodyTips();
  lines.push(`${'Body 390x844 title tap'.padEnd(30)} ${afterTitle.map((t) => t.date || 'no tip').join(' | ')}`);
  if (afterTitle.some((t) => t.date)) failures.push('Body 390x844: a tip left by a sideways drag stays after a tap elsewhere');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // The one date filter, every card's title in one place and dates under every line chart.
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    for (const view of [...FILTERED, 'settings'] as const) {
      const name = `${view} ${width}x${height}`;
      await open(view, width, height, mobile);
      await Bun.sleep(300);
      await frame(name, mobile);
      if (view === 'settings') {
        await sameButtons(name);
        continue;
      }
      // Its list has no chart to date.
      if (view === 'workouts') continue;
      await dateLabels(name);
      // "since first reading" and the all-time totals are the widest text the figures have.
      report(`${name} All time`, await shot(`${width}x${height}-all-time`), mobile ? 'width' : 'height');
    }
  }

  // Preferences and Workout types save a typed value when it is left or on Enter, clear it when it is
  // emptied, and refuse a value that is not valid with why under the field, saving nothing.
  {
    const name = 'Settings typed values';
    await open('settings', ONE_SCREEN.width, ONE_SCREEN.height, false, serve('typed', seedOverview));
    type Saved = { maxHeartRate: unknown; minWorkoutMinutes: number };
    const saved = () => page.evaluate<Saved>(`fetch('/api/settings').then((r) => r.json())`);
    /** Types `value` into the field `id` as a person would, then leaves it (or presses Enter). */
    const type = async (id: string, value: string, leave: 'blur' | 'Enter') => {
      await page.evaluate(`(() => {
        const el = document.querySelector('#${id}');
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      if (leave === 'Enter') await press('Enter', 13);
      else await page.evaluate(`document.querySelector('#${id}').blur()`);
      await Bun.sleep(300);
    };
    const field = (id: string) =>
      page.evaluate<{ value: string; invalid: boolean; why: string }>(`(() => {
        const el = document.querySelector('#${id}');
        if (!el) return { value: 'no field', invalid: false, why: '' };
        return { value: el.value, invalid: el.getAttribute('aria-invalid') === 'true', why: document.getElementById(el.getAttribute('aria-describedby'))?.textContent ?? '' };
      })()`);
    const expectSaved = async (what: string, test: string) => {
      await until(page, `${name}: ${what}`, `fetch('/api/settings').then((r) => r.json()).then((s) => ${test})`);
    };
    const buttons = await page.evaluate<string[]>(
      `[...document.querySelectorAll('.preferences button, .preferences form, .card:has(#min-workout-minutes) :is(button, form)')].map((b) => b.textContent || b.tagName)`,
    );
    if (buttons.length) failures.push(`${name}: Preferences or Workout types has ${buttons.join(', ')}, not only fields that save themselves`);
    const before = await saved();

    await page.evaluate(`document.querySelector('input[name="max-hr-kind"][value="birthday"]').click()`);
    await until(page, 'the birthday field', `!!document.querySelector('#max-hr-birthday')`);
    await type('max-hr-birthday', '2999-01-01', 'blur');
    const future = await field('max-hr-birthday');
    if (!future.invalid || !future.why.startsWith('Enter a date from') || future.value !== '2999-01-01')
      failures.push(`${name}: a birthday in the future shows ${JSON.stringify(future)}, not the typed date marked invalid with why`);
    if (JSON.stringify((await saved()).maxHeartRate) !== JSON.stringify(before.maxHeartRate)) failures.push(`${name}: a birthday in the future was saved`);

    await page.evaluate(`document.querySelector('input[name="max-hr-kind"][value="max"]').click()`);
    await until(page, 'the max heart rate field', `!!document.querySelector('#max-hr-bpm')`);
    await type('max-hr-bpm', '300', 'blur');
    const over = await field('max-hr-bpm');
    if (!over.invalid || !over.why.startsWith('Enter a whole number from 100 to 230')) failures.push(`${name}: 300 bpm shows ${JSON.stringify(over)}, not why it is refused`);
    await type('max-hr-bpm', '187', 'Enter');
    await expectSaved('187 bpm on Enter', `s.maxHeartRate?.bpm === 187`);
    await type('max-hr-bpm', '181', 'blur');
    await expectSaved('181 bpm when left', `s.maxHeartRate?.bpm === 181`);
    const shown = await field('max-hr-bpm');
    if (shown.value !== '181' || shown.invalid) failures.push(`${name}: after saving 181 bpm the field shows ${JSON.stringify(shown)}`);
    // What the browser cannot read, which it reports as empty ("-" in a number field, a date with a
    // part erased), is refused with why and keeps the saved value: it is not a clear.
    // Emptied without leaving it, then "-" typed.
    await page.evaluate(`(() => {
      const el = document.querySelector('#max-hr-bpm');
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '-', code: 'Minus', text: '-' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '-', code: 'Minus' });
    await page.evaluate(`document.querySelector('#max-hr-bpm').blur()`);
    await Bun.sleep(300);
    const minus = await field('max-hr-bpm');
    const afterMinus = await saved();
    if (!minus.invalid || !minus.why.startsWith('Enter a whole number')) failures.push(`${name}: "-" in the max heart rate shows ${JSON.stringify(minus)}, not why it is refused`);
    if ((afterMinus.maxHeartRate as { bpm?: number } | null)?.bpm !== 181) failures.push(`${name}: "-" in the max heart rate left ${JSON.stringify(afterMinus.maxHeartRate)} saved, not 181 bpm`);
    await type('max-hr-bpm', '', 'blur');
    await expectSaved('the max heart rate cleared when emptied', `s.maxHeartRate === null`);

    await type('min-workout-minutes', '61', 'blur');
    const long = await field('min-workout-minutes');
    if (!long.invalid || !long.why.startsWith('Enter a whole number from 0 to 60')) failures.push(`${name}: 61 minutes shows ${JSON.stringify(long)}, not why it is refused`);
    if ((await saved()).minWorkoutMinutes !== before.minWorkoutMinutes) failures.push(`${name}: 61 minutes was saved`);
    await type('min-workout-minutes', '10', 'Enter');
    await expectSaved('10 minutes on Enter', `s.minWorkoutMinutes === 10`);
    await type('min-workout-minutes', '', 'blur');
    await expectSaved('the minimum length back to 3 when emptied', `s.minWorkoutMinutes === 3`);
    await until(page, `${name}: the emptied minimum length showing 3`, `document.querySelector('#min-workout-minutes').value === '3'`);

    await page.evaluate(`document.querySelector('input[name="max-hr-kind"][value="birthday"]').click()`);
    await until(page, 'the birthday field', `!!document.querySelector('#max-hr-birthday')`);
    await type('max-hr-birthday', '1985-03-02', 'blur');
    await expectSaved('a birthday when left', `s.maxHeartRate?.date === '1985-03-02'`);
    await page.evaluate(`document.querySelector('#max-hr-birthday').focus()`);
    await press('Backspace', 8);
    const erased = await page.evaluate<boolean>(`document.querySelector('#max-hr-birthday').validity.badInput`);
    await page.evaluate(`document.querySelector('#max-hr-birthday').blur()`);
    await Bun.sleep(300);
    const partBirthday = await field('max-hr-birthday');
    const afterErase = await saved();
    if (!erased) failures.push(`${name}: Backspace in the birthday did not leave a part-erased date, so that case is not checked`);
    if (!partBirthday.invalid || !partBirthday.why.startsWith('Enter a date from'))
      failures.push(`${name}: a part-erased birthday shows ${JSON.stringify(partBirthday)}, not why it is refused`);
    if ((afterErase.maxHeartRate as { date?: string } | null)?.date !== '1985-03-02')
      failures.push(`${name}: a part-erased birthday left ${JSON.stringify(afterErase.maxHeartRate)} saved, not 1985-03-02`);
    lines.push(`${name.padEnd(30)} refuses 2999-01-01, 300 bpm, "-", 61 minutes and a part-erased birthday with why; saves 187 on Enter, 181 when left, 10 minutes; emptying clears`);
    await windowShot('settings-typed-values');
  }

  // A list that scrolls in its card keeps its place behind a workout's sheet, as the page does.
  await open('workouts', ONE_SCREEN.width, ONE_SCREEN.height, false);
  await page.evaluate(`(() => {
    const list = document.querySelector('.workout-list');
    list.scrollTop = 200;
    const top = list.getBoundingClientRect().top;
    const button = [...list.querySelectorAll('.workout-open')].find((b) => b.getBoundingClientRect().top > top);
    button.focus({ preventScroll: true });
    button.click();
  })()`);
  await until(page, 'the sheet over the list', `!!document.querySelector('.sheet')`);
  const listTop = () => page.evaluate<number>(`document.querySelector('.workout-list').scrollTop`);
  const kept = await wheelOverSheet(listTop);
  await closeSheet('Workout History list');
  kept.push(await listTop());
  lines.push(`${'Workout History list'.padEnd(30)} at 200, behind the sheet and once closed ${[...new Set(kept)].join('/')}`);
  if (kept.some((y) => y !== 200)) failures.push('Workout History: the list moves behind the workout sheet');

  // A list scrolled to its end opens at its top once its filter or range changes what it shows. A blank
  // page first, as the address alone does not load the page again and would keep the last one's choices.
  for (const { view, name, list, change } of [
    { view: 'workouts', name: 'Workout History by type', list: '.workout-list', change: strengthOnly },
    { view: 'workouts', name: 'Workout History by range', list: '.workout-list', change: rangeButton('30 days') },
    { view: 'strength', name: 'Strength muscles by range', list: '.muscle-list', change: rangeButton('30 days') },
    { view: 'strength', name: 'Strength movements by effort', list: '.movement-rows', change: `(() => { const s = document.querySelector('.movement-filters label:last-child select'); s.value = 'at-the-limit'; s.dispatchEvent(new Event('change', { bubbles: true })); })()` },
  ] as const) {
    await page.send('Page.navigate', { url: 'about:blank' });
    await open(view, ONE_SCREEN.width, ONE_SCREEN.height, false);
    const from = await page.evaluate<number>(`(() => { const el = document.querySelector('${list}'); el.scrollTop = el.scrollHeight; return el.scrollTop; })()`);
    await page.evaluate(change);
    // A moment for the new rows to arrive.
    await Bun.sleep(400);
    const to = await page.evaluate<number>(`document.querySelector('${list}').scrollTop`);
    lines.push(`${name.padEnd(30)} list at ${from}, then changed: at ${to}`);
    if (from <= 0) failures.push(`${name}: the list does not scroll, so its reset is not checked`);
    if (to !== 0) failures.push(`${name}: the changed list opens ${to} px down`);
  }

  // A date button narrows Workout History's list. Its lifts alone, all of them shown, as the first page of
  // every type is all within 30 days.
  await page.send('Page.navigate', { url: 'about:blank' });
  await open('workouts', ONE_SCREEN.width, ONE_SCREEN.height, false);
  const rows = `document.querySelectorAll('.workout-list > li').length`;
  const firstPage = await page.evaluate<number>(rows);
  await page.evaluate(strengthOnly);
  await until(page, 'only lifts in Workout History', `[...document.querySelectorAll('.workout-list > li')].every((li) => li.textContent.includes('Full Body Strength'))`);
  await page.evaluate(`[...document.querySelectorAll('.workouts button')].find((b) => b.textContent === 'Show more').click()`);
  await until(page, "Workout History's second page", `${rows} > ${firstPage}`);
  const listed = await page.evaluate<number>(rows);
  await page.evaluate(rangeButton('30 days'));
  await until(page, 'Workout History to list fewer workouts once 30 days is pressed', `${rows} < ${listed}`);
  lines.push(`${'Workout History in 30 days'.padEnd(30)} ${listed} lifts, then ${await page.evaluate<number>(rows)}`);

  // On a phone the chosen movement's chart opens under its row, on screen, wherever the row is; the
  // page loads unscrolled. A blank page first, as a reload keeps the old scroll position.
  await page.send('Page.navigate', { url: 'about:blank' });
  await open('strength', 390, 844, true);
  // A moment for the charts to take their measured size.
  await Bun.sleep(400);
  const loaded = await page.evaluate<{ y: number; under: boolean }>(
    `({ y: scrollY, under: !!document.querySelector('.movement-rows > li:first-child svg.movement-chart') })`,
  );
  lines.push(`${'Strength 390x844 loaded'.padEnd(30)} page at ${loaded.y}, first movement's chart ${loaded.under ? 'under its row' : 'elsewhere'}`);
  if (loaded.y !== 0) failures.push(`Strength 390x844: loading the page scrolls it to ${loaded.y}`);
  if (!loaded.under) failures.push("Strength 390x844: the first movement's chart is not under its row");
  /** Fails unless choosing the nth movement, from mid-screen, leaves its row's name, its card's heading and its whole chart on screen. */
  const chosenInView = async (n: number, by: 'press' | 'Enter') => {
    const name = `Strength 390x844 row ${n} by ${by}`;
    const button = `document.querySelectorAll('.movement-rows > li')[${n - 1}]?.querySelector('button.movement-row')`;
    const row = await page.evaluate<{ title: string; x: number; y: number } | null>(`(() => {
      const el = ${button};
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { title: el.querySelector('.movement-name').textContent, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!row) throw new Error(`${name}: no such movement to choose`);
    if (by === 'press') {
      for (const type of ['mousePressed', 'mouseReleased'])
        await page.send('Input.dispatchMouseEvent', { type, x: row.x, y: row.y, button: 'left', clickCount: 1 });
    } else {
      await page.evaluate(`${button}.focus({ preventScroll: true })`);
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }
    await until(
      page,
      `the chart of ${row.title}`,
      `['One Rep Max', 'Heaviest'].some((t) => document.querySelector('.movement-progress h2')?.textContent === ${JSON.stringify(row.title)} + ' ' + t) && !!document.querySelector('svg.movement-chart') && ${NOT_BUSY}`,
    );
    await Bun.sleep(300);
    const r = await page.evaluate<{ parts: Record<string, [number, number]>; scrollWidth: number; focused: boolean }>(`(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
      return {
        parts: {
          row: box(${button}.querySelector('.movement-name')),
          heading: box(document.querySelector('.movement-progress h2')),
          chart: box(document.querySelector('svg.movement-chart')),
        },
        scrollWidth: document.documentElement.scrollWidth,
        focused: document.activeElement === ${button},
      };
    })()`);
    lines.push(`${name.padEnd(30)} ${Object.entries(r.parts).map(([k, [top, bottom]]) => `${k} ${top}-${bottom}`).join(', ')} of 0-844`);
    for (const [part, [top, bottom]] of Object.entries(r.parts))
      if (top < 0 || bottom > 844) failures.push(`${name}: the ${part} is off screen (${top} to ${bottom} of 844)`);
    if (r.scrollWidth > 390) failures.push(`${name}: scrolls sideways by ${r.scrollWidth - 390} px`);
    if (by === 'Enter' && !r.focused) failures.push(`${name}: the row loses the focus`);
  };
  // The first is chosen on load, and again once another has been.
  for (const n of [1, 20, 40, 1]) await chosenInView(n, 'press');
  await chosenInView(20, 'Enter');
  const effortFilter = `document.querySelector('.movement-filters label:last-child select')`;
  await page.evaluate(`(() => { const s = ${effortFilter}; s.value = 'room-to-push'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await chosenInView(10, 'press');
  const filtered = await page.evaluate<string>(`${effortFilter}.value`);
  if (filtered !== 'room-to-push') failures.push(`Strength 390x844: choosing a movement changes the effort filter to ${filtered}`);
  if (shots) {
    // The viewport only: what the person sees after the tap.
    const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, 'strength-390x844-chosen.png'), Buffer.from(data, 'base64'));
  }

  // The chosen movement's card is titled by its value, and holds its effort bar with every label whole
  // and no segment for an empty zone; the list's dropdowns are drawn like its search box.
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    const name = `Strength movement ${width}x${height}`;
    await page.send('Page.navigate', { url: 'about:blank' });
    await open('strength', width, height, mobile);
    await until(page, `the effort bar at ${width}x${height}`, `!!document.querySelector('.movement-progress .effort-bar') && ${NOT_BUSY}`);
    const m = await page.evaluate<{ title: string; segments: { text: string; clipped: boolean }[]; empty: number; selects: string[]; search: string }>(`(() => {
      const look = (el) => { const c = getComputedStyle(el); return [c.height, c.borderTopWidth, c.borderTopStyle, c.borderTopColor, c.borderRadius].join(' '); };
      const segments = [...document.querySelectorAll('.movement-progress .effort-bar > span')];
      return {
        title: document.querySelector('.movement-progress h2').textContent,
        segments: segments.map((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > el.parentElement.getBoundingClientRect().right + 0.5 })),
        empty: segments.filter((el) => / 0%$/.test(el.textContent) || el.getBoundingClientRect().width === 0).length,
        selects: [...document.querySelectorAll('.movement-filters select')].map(look),
        search: look(document.querySelector('.movement-filters input')),
      };
    })()`);
    lines.push(`${name.padEnd(30)} "${m.title}", bar ${m.segments.map((x) => x.text).join(' | ')}, ${m.selects.length} dropdowns`);
    if (!/ (One Rep Max|Heaviest)$/.test(m.title)) failures.push(`${name}: the card is titled "${m.title}"`);
    if (m.segments.length === 0) failures.push(`${name}: the card has no effort bar segments`);
    for (const x of m.segments.filter((x) => x.clipped)) failures.push(`${name}: the effort label "${x.text}" is cut off`);
    if (m.empty > 0) failures.push(`${name}: the effort bar has ${m.empty} segment(s) for an empty zone`);
    if (m.selects.length !== 2) failures.push(`${name}: ${m.selects.length} dropdowns, not Muscle and Effort`);
    for (const look of m.selects) if (look !== m.search) failures.push(`${name}: a dropdown is drawn ${look}, the search box ${m.search}`);
    if (shots) {
      const { data } = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `strength-${width}x${height}-movement.png`), Buffer.from(data, 'base64'));
    }
  }

  // The Movements page is now part of Strength's: its old address opens it. A blank page first, as a
  // new hash alone does not load the page again.
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Page.navigate', { url: `${fullUrl}#movements` });
  await until(page, 'the Strength page at #movements', LOADED.strength);
  const tab = await page.evaluate<string>(`document.querySelector('nav [aria-current]')?.textContent ?? ''`);
  lines.push(`${'#movements'.padEnd(30)} opens the ${tab} tab`);
  if (tab !== 'Strength') failures.push(`#movements opens "${tab}", not Strength`);

  // Windows short enough to scroll: the page stays put behind a workout's sheet, wherever it opens from.
  await open('overview', 1280, 600, false);
  await lockedBehindSheet('Overview 1280x600', `document.querySelector('button.day[tabindex="0"]')`);
  await open('workouts', 1280, 450, false);
  await lockedBehindSheet('Workout History 1280x450', `document.querySelectorAll('.workout-open')[8]`);
  await open('settings', 1280, 450, false);
  await lockedBehindSheet('Settings 1280x450', `document.querySelector('[aria-label="Tonal settings"]')`);

  // Paging replaces the sheet; closing it still gives focus back to the day that opened the first one.
  await open('overview', 1280, 720, false, pagedUrl);
  const pagedDay = `[...document.querySelectorAll('button.day')].find((b) => b.getAttribute('aria-label').startsWith(${JSON.stringify(
    new Date(`${SESSION_DAY}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }),
  )}))`;
  await page.evaluate(`(() => { const el = ${pagedDay}; el.focus({ preventScroll: true }); el.click(); })()`);
  const place = (n: number) => `document.querySelector('.sheet-pager .chip')?.textContent.startsWith('${n} of ')`;
  await until(page, 'the first of a day of workouts', place(1));
  await press('ArrowRight', 39);
  await until(page, 'the next of a day of workouts', place(2));
  await press('Escape', 27);
  const pagedBack = await page.evaluate<boolean>(`!document.querySelector('.sheet') && document.activeElement === ${pagedDay}`);
  lines.push(`${'Paged sheet'.padEnd(30)} closed on its second workout, focus ${pagedBack ? 'back on' : 'not on'} the day`);
  if (!pagedBack) failures.push('Paged sheet: closing it after paging does not give focus back to the day that opened it');

  /**
   * Opens the workout sheet from the first of `selector`'s elements (the latest first with
   * `latestFirst`) that has a workout with a sheet, by a real click or by focus and Enter. Fails unless
   * one opens, on the first of its workouts, with no list drawn under its card, and Escape gives focus
   * back to it.
   */
  const opensFrom = async (name: string, selector: string, by: 'click' | 'Enter', latestFirst = false) => {
    const all = `[...document.querySelectorAll(${JSON.stringify(selector)})]`;
    const count = await page.evaluate<number>(`${all}.length`);
    for (let n = 0; n < Math.min(count, 12); n++) {
      const el = `${all}[${latestFirst ? count - 1 - n : n}]`;
      const at = await page.evaluate<{ x: number; y: number }>(`(() => {
        const el = ${el};
        el.scrollIntoView({ block: 'center' });
        const b = el.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      })()`);
      if (by === 'click') {
        for (const type of ['mousePressed', 'mouseReleased'])
          await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
      } else {
        await page.evaluate(`${el}.focus()`);
        await press('Enter', 13);
      }
      let opened = false;
      for (let i = 0; i < 15 && !opened; i++) {
        opened = await page.evaluate<boolean>(`!!document.querySelector('.sheet')`);
        if (!opened) await Bun.sleep(100);
      }
      // Nothing in it has a sheet, so it opens nothing: try the next.
      if (!opened) continue;
      const pager = await page.evaluate<string>(`document.querySelector('.sheet-pager .chip')?.textContent ?? ''`);
      const listed = await page.evaluate<boolean>(`!!document.querySelector('.cardio-workouts, .muscle-workouts, .muscles .muscle-detail')`);
      await windowShot(name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
      await press('Escape', 27);
      await until(page, `the ${name} sheet to close`, `!document.querySelector('.sheet')`);
      const back = await page.evaluate<boolean>(`document.activeElement === ${el}`);
      lines.push(`${name.padEnd(30)} opens ${pager || 'one workout'}, focus ${back ? 'back on' : 'not on'} it once closed`);
      if (pager && !pager.startsWith('1 of ')) failures.push(`${name}: opens on "${pager}", not the first workout`);
      if (listed) failures.push(`${name}: a list of workouts is drawn under the card`);
      if (!back) failures.push(`${name}: closing the sheet does not give focus back to what opened it`);
      return;
    }
    failures.push(`${name}: none of ${count} ${selector} opens a workout sheet`);
  };
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    const size = `${width}x${height}`;
    await open('overview', width, height, mobile, pagedUrl);
    const figures = await page.evaluate<boolean>(
      `!!document.querySelector('.muscles title, .muscles [title]') || [...document.querySelectorAll('.muscles g.muscle')].some((g) => /\\d/.test(g.getAttribute('aria-label') ?? ''))`,
    );
    if (figures) failures.push(`Overview ${size}: the muscle load card has hover text or a figure in a label`);
    await opensFrom(`Muscle tag ${size}`, '.muscles .muscle-tag', 'click');
    await opensFrom(`Muscle region ${size}`, '.muscles g.muscle', 'Enter');
    await opensFrom(`Overview week ${size}`, '.cardio .week-target', 'click', true);
    await open('cardio', width, height, mobile);
    await opensFrom(`Cardio week ${size}`, '.cardio .week-target', 'click', true);
  }

  const tonalSettings = '[aria-label="Tonal settings"]';
  const openTonal = async (name: string) => {
    await focus(tonalSettings);
    await press('Enter', 13);
    await until(page, `the ${name}`, `!!document.querySelector('.sheet')`);
  };
  /** Types a made-up sign-in into Tonal's open dialog and sends it with Enter; gives the password as typed. */
  const signIn = async () => {
    for (const [field, value] of [['username', 'person@example.com'], ['password', 'made-up']] as const) {
      await focus(`#connect-tonal-${field}`);
      await page.send('Input.insertText', { text: value });
    }
    const typed = await page.evaluate<string>(`document.querySelector('#connect-tonal-password').value`);
    await press('Enter', 13);
    return typed;
  };

  // A source's dialog, by keyboard alone, on a scratch server of its own, as it ends disconnected.
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    const size = `${width}x${height}`;
    const name = `Source dialog ${size}`;
    await open('settings', width, height, mobile, serve(`source-${size}`, seedOverview));
    const buttons = await page.evaluate<string[]>(`[...document.querySelectorAll('.sources li')].map((li) => li.querySelector('button.icon-button[aria-haspopup="dialog"]')?.getAttribute('aria-label') ?? '')`);
    if (buttons.length < 4 || buttons.some((b) => !b.endsWith(' settings'))) failures.push(`${name}: not every source has a settings button (${buttons.join(', ')})`);
    // Each connected source's Sync is an icon button the size of its settings button, named and with a tip.
    const syncs = await page.evaluate<{ label: string; tip: string; icon: boolean; size: string; settings: string }[]>(`[...document.querySelectorAll('.sources li')].flatMap((li) => {
      const sync = li.querySelector('button[aria-label^="Sync"]');
      if (!sync) return [];
      const size = (el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); };
      return [{ label: sync.getAttribute('aria-label'), tip: sync.title, icon: sync.classList.contains('icon-button') && !sync.textContent.trim(), size: size(sync), settings: size(li.querySelector('[aria-haspopup="dialog"]')) }];
    })`);
    lines.push(`${''.padEnd(30)} Sync: ${syncs.map((x) => `${x.label} ${x.size}`).join(', ') || 'none'}`);
    if (!syncs.length) failures.push(`${name}: no connected source shows Sync, so its button is not checked`);
    for (const x of syncs) {
      if (!x.icon || x.size !== x.settings || !x.tip || x.tip !== x.label)
        failures.push(`${name}: ${x.label} is ${x.icon ? 'an icon' : 'not an icon'} ${x.size} (settings ${x.settings}) with tip "${x.tip}"`);
    }
    await openTonal(name);
    await windowShot(`settings-${size}-source`);
    const r = await page.evaluate<{ box: [number, number, number, number]; over: number; page: number }>(`(() => {
      const el = document.querySelector('.sheet');
      const backdrop = document.querySelector('.sheet-backdrop');
      const b = el.getBoundingClientRect();
      return { box: [b.left, b.top, b.right, b.bottom].map(Math.round), over: Math.max(el.scrollWidth - el.clientWidth, backdrop.scrollWidth - backdrop.clientWidth), page: document.documentElement.scrollWidth };
    })()`);
    lines.push(`${name.padEnd(30)} at ${r.box.join(',')}, ${r.over} px wider than its window; buttons: ${buttons.join(', ')}`);
    if (r.box[0] < 0 || r.box[1] < 0 || r.box[2] > width || r.box[3] > height) failures.push(`${name}: leaves the window (${r.box.join(',')})`);
    const across = sheetAcross(r.box, width, mobile);
    if (across) failures.push(`${name}: ${across}`);
    if (r.page > width) failures.push(`${name}: the page behind is ${r.page} px wide`);
    if (r.over > 0) failures.push(`${name}: scrolls sideways by ${r.over} px`);
    await sameButtons(`${name} open`);
    await keysStayInside(name);
    if (!(await page.evaluate<boolean>(`document.activeElement === document.querySelector('${tonalSettings}')`))) failures.push(`${name}: Escape does not give focus back to the settings button`);

    // A sign-in that fails (vendor calls are refused here) says why inside the dialog.
    await openTonal(name);
    const typed = await signIn();
    await until(page, `the ${name}'s refused sign-in`, `!!document.querySelector('.sheet [role="alert"]') && document.querySelector('#connect-tonal-password').value === ''`);
    const refused = await page.evaluate<string>(`document.querySelector('.sheet [role="alert"]').textContent`);
    await windowShot(`settings-${size}-source-refused`);
    if (typed !== 'made-up') failures.push(`${name}: its password field cannot be typed in, so its clearing is not checked`);
    if (!refused.includes('could not be reached')) failures.push(`${name}: a refused sign-in shows "${refused}"`);
    await press('Escape', 27);
    if (await page.evaluate<boolean>(`!!document.querySelector('.sheet')`)) failures.push(`${name}: Escape does not close it after a refused sign-in`);

    await openTonal(name);
    await focus('.sheet-disconnect button');
    await press('Enter', 13);
    await until(page, `the ${name} to close once disconnected`, `!document.querySelector('.sheet')`);
    const row = await page.evaluate<string>(`document.querySelector('${tonalSettings}').closest('li').textContent`);
    lines.push(`${''.padEnd(30)} refused sign-in "${refused}"; disconnected, its row reads "${row}"`);
    if (row !== 'TonalNot connected') failures.push(`${name}: once disconnected its row reads "${row}"`);
  }

  // Going Back, a phone's way out of a full-screen dialog, while the vendor has yet to answer: a sign-in
  // that then fails says so on the page.
  const left = 'Source dialog left by Back';
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const slowly = (() => answered.then(() => refuse(''))) as unknown as typeof fetch;
  await open('overview', 390, 844, true, serve('source-left', seedOverview, slowly));
  await page.evaluate(`location.hash = 'settings'`);
  await until(page, 'Settings from the Overview', `!!document.querySelector('${tonalSettings}') && ${NOT_BUSY}`);
  await openTonal(left);
  await signIn();
  await until(page, `the ${left} to be connecting`, `document.querySelector('.sheet .credentials button').textContent === 'Connecting…'`);
  await page.evaluate('history.back()');
  await until(page, 'the Overview after Back', `${LOADED.overview} && !document.querySelector('.sheet')`);
  answer();
  // Time for the refusal to come back.
  await Bun.sleep(500);
  const pageError = await page.evaluate<string>(`document.querySelector('.card.error')?.textContent ?? ''`);
  lines.push(`${left.padEnd(30)} the page then says "${pageError}"`);
  if (!pageError.includes('could not be reached')) failures.push(`${left}: a sign-in that fails after it shows ${pageError ? `"${pageError}"` : 'no error'}`);

  // A sheet taller than its window opens at its top, its title in view, with focus in it, and is as
  // tall as the window less the backdrop's padding, scrolling inside itself while neither the page nor
  // the backdrop does. A blank page first, as the address alone does not load the page again and would
  // keep an open sheet. On a computer a click on the backdrop closes it, and a press that starts in it
  // and ends on the backdrop does not.
  const tallOpener = `[...document.querySelectorAll('.workout-open')].find((b) => b.textContent === 'Full Body Strength')`;
  const openTall = async (name: string) => {
    await page.evaluate(`(() => { const el = ${tallOpener}; el.focus({ preventScroll: true }); el.click(); })()`);
    await until(page, `the ${name}`, `!!document.querySelector('.sheet')`);
  };
  const mouse = async (type: string, at: { x: number; y: number }) =>
    page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  for (const [width, height, mobile] of [[390, 844, true], [ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false]] as const) {
    const name = `Tall sheet ${width}x${height}`;
    await page.send('Page.navigate', { url: 'about:blank' });
    await open('workouts', width, height, mobile);
    const root = await page.evaluate<number>('document.documentElement.clientWidth');
    await openTall(name);
    // A moment for focus to move, and any scroll it causes.
    await Bun.sleep(100);
    await windowShot(`${width}x${height}-tall-sheet`);
    const r = await page.evaluate<{ top: number; over: number; title: number; bottom: number; height: number; backdrop: number; bar: number; root: number; scrollY: number }>(`(() => {
      const el = document.querySelector('.sheet');
      const backdrop = document.querySelector('.sheet-backdrop');
      const title = document.querySelector('.sheet-title').getBoundingClientRect();
      return {
        top: Math.round(el.scrollTop),
        over: el.scrollHeight - el.clientHeight,
        title: Math.round(title.top),
        bottom: Math.round(title.bottom),
        height: Math.round(el.getBoundingClientRect().height),
        backdrop: Math.max(backdrop.scrollHeight - backdrop.clientHeight, backdrop.scrollWidth - backdrop.clientWidth),
        bar: backdrop.offsetWidth - backdrop.clientWidth,
        root: document.documentElement.clientWidth,
        scrollY,
      };
    })()`);
    const opened = (await focused()).inside;
    await press('Tab', 9);
    const tabbed = (await focused()).inside;
    // The wheel over the sheet's middle scrolls the sheet and nothing behind it.
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: 300 });
    await Bun.sleep(250);
    const wheeled = await page.evaluate<{ sheet: number; backdrop: number; page: number }>(
      `({ sheet: document.querySelector('.sheet').scrollTop, backdrop: document.querySelector('.sheet-backdrop').scrollTop, page: scrollY })`,
    );
    // The backdrop keeps 48 px above and below on a computer.
    const tall = mobile ? height : height - 96;
    lines.push(
      `${name.padEnd(30)} scrolled ${r.top} of ${r.over}, ${r.height} px tall, title at ${r.title}, focus ${opened ? 'in' : 'out of'} it, after Tab ${tabbed ? 'in' : 'out of'} it; wheeled, it scrolled to ${Math.round(wheeled.sheet)}`,
    );
    if (r.over <= 0) failures.push(`${name}: the sheet fits the window, so how a taller one opens is not checked`);
    if (r.top !== 0) failures.push(`${name}: opens scrolled down by ${r.top} px`);
    if (r.title < 0 || r.bottom > height) failures.push(`${name}: its title is out of view`);
    if (r.height !== tall) failures.push(`${name}: is ${r.height} px tall, not ${tall}, the window less the backdrop's margins`);
    if (r.backdrop > 0 || r.bar > 0 || wheeled.backdrop !== 0) failures.push(`${name}: the backdrop scrolls`);
    if (r.root !== root) failures.push(`${name}: the page gains a scrollbar (${root} px wide, then ${r.root})`);
    if (wheeled.page !== r.scrollY) failures.push(`${name}: the page scrolls behind it`);
    if (wheeled.sheet <= 0) failures.push(`${name}: does not scroll inside`);
    if (!opened) failures.push(`${name}: focus does not move into it`);
    if (!tabbed) failures.push(`${name}: Tab leaves it instead of reaching its controls`);
    // Scrolled to its bottom, its X is still at its top right, and there is no Close button at the bottom.
    const x = await page.evaluate<{ top: number; right: number; inView: boolean; closes: number }>(`(() => {
      const el = document.querySelector('.sheet');
      el.scrollTop = el.scrollHeight;
      const card = el.getBoundingClientRect();
      const b = el.querySelector('.sheet-close').getBoundingClientRect();
      const closes = [...el.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Close' && b.getBoundingClientRect().height > 0).length;
      return { top: Math.round(b.top - card.top), right: Math.round(card.right - b.right), inView: b.top >= card.top && b.bottom <= card.bottom, closes };
    })()`);
    await windowShot(`${width}x${height}-tall-sheet-bottom`);
    lines.push(`${''.padEnd(30)} scrolled to its bottom, its X is ${x.top} px from its top and ${x.right} px from its right`);
    if (!x.inView || x.top > 20 || x.right > 20) failures.push(`${name}: scrolled to its bottom, its X is ${x.top} px from its top and ${x.right} px from its right, not at its top right`);
    if (x.closes) failures.push(`${name}: has a Close button with words, not only its X`);
    await page.evaluate(`document.querySelector('.sheet').scrollTop = 0`);
    // From the sheet itself, as it opened.
    await focus('.sheet');
    await keysStayInside(name);
    if (mobile) continue;

    // Beside the card, clear of it: the backdrop.
    const outside = { x: 8, y: 300 };
    await openTall(name);
    await mouse('mousePressed', outside);
    await mouse('mouseReleased', outside);
    const clicked = await page.evaluate<boolean>(`!document.querySelector('.sheet') && document.activeElement === ${tallOpener}`);
    await openTall(name);
    const inside = { x: width / 2, y: height / 2 };
    await mouse('mousePressed', inside);
    await mouse('mouseMoved', outside);
    await mouse('mouseReleased', outside);
    const dragged = await page.evaluate<boolean>(`!!document.querySelector('.sheet')`);
    lines.push(
      `${''.padEnd(30)} a click on the backdrop ${clicked ? 'closes it, focus back on its row' : 'does not close it with focus back'}; a press from it to the backdrop ${dragged ? 'leaves it open' : 'closes it'}`,
    );
    if (!clicked) failures.push(`${name}: a click on the backdrop does not close it with focus back on what opened it`);
    if (!dragged) failures.push(`${name}: a press that starts in it and ends on the backdrop closes it`);
    await press('Escape', 27);
  }

  // The charts the other fixtures never draw: a movement's progression, and a ride's performance and heart rate zones.
  for (const [width, height, mobile] of [[ONE_SCREEN.width, ONE_SCREEN.height, false], [LARGE_SCREEN.width, LARGE_SCREEN.height, false], [390, 844, true]] as const) {
    const size = `${width}x${height}`;
    await open('strength', width, height, mobile, chartsUrl);
    await page.evaluate(`document.querySelector('.movement-row').click()`);
    await until(page, 'the progression chart', `!!document.querySelector('svg.movement-chart') && ${NOT_BUSY}`);
    report(`Movement chart ${size}`, await shot(`${size}-charts`), null);
    await open('workouts', width, height, mobile, chartsUrl);
    await page.evaluate(`[...document.querySelectorAll('.workout-open')].find((b) => b.textContent.includes('Ride')).click()`);
    await until(page, `the sheet of ${RIDE}`, `document.querySelectorAll('.sheet-chart svg').length === 2 && ${NOT_BUSY}`);
    report(`Peloton sheet ${size}`, await shot(`${size}-sheet`), 'width');
    const sheet = await page.evaluate<{ zones: number; over: number; box: [number, number, number, number] }>(`(() => {
      const el = document.querySelector('.sheet');
      const backdrop = document.querySelector('.sheet-backdrop');
      const b = el.getBoundingClientRect();
      return {
        zones: el.querySelectorAll('.cardio-zone').length,
        over: Math.max(el.scrollWidth - el.clientWidth, backdrop.scrollWidth - backdrop.clientWidth),
        box: [b.left, b.top, b.right, b.bottom].map(Math.round),
      };
    })()`);
    lines.push(`${`Peloton sheet ${size}`.padEnd(30)} at ${sheet.box.join(',')}, ${sheet.zones} heart rate zones, ${sheet.over} px wider than its window`);
    const across = sheetAcross(sheet.box, width, mobile);
    if (across) failures.push(`Peloton sheet ${size}: ${across}`);
    if (sheet.zones !== 6) failures.push(`Peloton sheet ${size}: shows ${sheet.zones} heart rate zones, not 6`);
    if (sheet.over > 0) failures.push(`Peloton sheet ${size}: scrolls sideways by ${sheet.over} px`);
  }

  // On a phone the tab bar shows the open page's whole tab, moving nothing but itself.
  /** Fails unless the bar, once it has every tab, shows the whole of `view`'s, marked as current. */
  const tabInView = async (name: string, view: PageId) => {
    // A page can count as loaded before all its tabs exist.
    await until(page, `the tab of ${name}`, `document.querySelectorAll('.tab').length === ${PAGES.length} && !!document.querySelector('.tab[href="#${view}"][aria-current]')`);
    const r = await page.evaluate<{ left: number; right: number; bar: number; scrolled: number; page: string; focus: string }>(`(() => {
      const bar = document.querySelector('.tabs');
      const b = bar.getBoundingClientRect();
      const t = bar.querySelector('[aria-current]').getBoundingClientRect();
      return { left: t.left - b.left, right: t.right - b.left, bar: b.width, scrolled: bar.scrollLeft, page: scrollX + ',' + scrollY, focus: document.activeElement.tagName };
    })()`);
    lines.push(`${name.padEnd(30)} tab at ${r.left.toFixed(1)} to ${r.right.toFixed(1)} of the bar's ${r.bar} px, scrolled ${r.scrolled}`);
    if (r.left < -0.5 || r.right > r.bar + 0.5) failures.push(`${name}: its tab is not wholly in view (${r.left.toFixed(1)} to ${r.right.toFixed(1)} of ${r.bar} px)`);
    return r;
  };
  /** Loads the page afresh: from a blank one, as a new address alone does not load it again. */
  const openAfresh = async (view: PageId) => {
    await page.send('Page.navigate', { url: 'about:blank' });
    await open(view, 390, 844, true, fullUrl);
  };
  for (const { id, label } of PAGES) {
    const name = `${label} 390x844 tab`;
    await openAfresh(id);
    const r = await tabInView(name, id);
    await windowShot(`${id}-390x844-tab`);
    if (r.page !== '0,0') failures.push(`${name}: loading the page scrolls it to ${r.page}`);
    if (r.focus !== 'BODY') failures.push(`${name}: loading the page moves the focus to ${r.focus}`);
  }

  // Still on the last page, Workout History. The mark tells the old document from the reloaded one.
  await page.evaluate('window.beforeReload = true');
  await page.send('Page.reload');
  await until(page, 'Workout History after a reload', `!window.beforeReload && ${LOADED.workouts}`);
  await tabInView('Workout History reloaded', 'workouts');

  // Scrolled by hand, the bar stays there when the page shows new data.
  await page.evaluate(`document.querySelector('.tabs').scrollLeft = 0`);
  await page.evaluate(rangeButton('30 days'));
  await until(page, 'Workout History in 30 days', NOT_BUSY);
  await Bun.sleep(200);
  const byHand = await page.evaluate<number>(`document.querySelector('.tabs').scrollLeft`);
  lines.push(`${'Tab bar scrolled by hand'.padEnd(30)} to 0, then at ${byHand} with new data`);
  if (byHand !== 0) failures.push(`Tab bar: scrolled by hand to 0, new data moves it to ${byHand}`);

  await openAfresh('overview');
  await page.evaluate(`location.hash = 'workouts'`);
  await tabInView('Overview to Workout History', 'workouts');
  await page.evaluate('history.back()');
  await tabInView('Back to Overview', 'overview');

  // Turning the phone changes only the window's size: tabs that fitted in landscape may not upright.
  /** Turns the phone to `width` x `height` without reloading. */
  const turn = async (width: number, height: number) => {
    asked = { width, height };
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await until(page, `the tab bar at ${width} px`, `document.querySelector('.tabs').getBoundingClientRect().right <= ${width}`);
    await Bun.sleep(200);
  };
  /** Fails unless `view`'s tab is wholly in view, and the page unscrolled and unfocused, after a turn. */
  const turnedInView = async (name: string, view: PageId) => {
    const r = await tabInView(name, view);
    if (r.page !== '0,0') failures.push(`${name}: turning the phone scrolls the page to ${r.page}`);
    if (r.focus !== 'BODY') failures.push(`${name}: turning the phone moves the focus to ${r.focus}`);
  };
  for (const { id, label } of [{ id: 'body', label: 'Body' }, { id: 'workouts', label: 'Workout History' }] as const) {
    await openAfresh(id);
    await turn(844, 390);
    await turn(390, 844);
    await turnedInView(`${label} turned and back`, id);
    await page.send('Page.navigate', { url: 'about:blank' });
    await open(id, 844, 390, true, fullUrl);
    await turn(390, 844);
    await turnedInView(`${label} opened turned, upright`, id);
  }

  // Turned sideways, the Strength cards stack: each must hold its content or scroll inside itself.
  /** Fails when a Strength card that does not scroll inside itself is shorter than its content, or two
      cards overlap. A card inside another (a movement's chart under its row on a phone) is its card's content. */
  const cardsApart = async (name: string) => {
    await Bun.sleep(400);
    const cards = await page.evaluate<{ label: string; top: number; bottom: number; left: number; right: number; over: number; overflow: string }[]>(`
      [...document.querySelectorAll('.strength-page .card')].filter((c) => c.getBoundingClientRect().width > 0 && !c.parentElement.closest('.card')).map((c) => {
        const r = c.getBoundingClientRect();
        return { label: c.getAttribute('aria-label') ?? c.querySelector('h2')?.textContent ?? '?', top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left, right: r.right, over: c.scrollHeight - c.clientHeight, overflow: getComputedStyle(c).overflowY };
      })`);
    lines.push(`${name.padEnd(30)} ${cards.map((c) => `${c.label} ${c.top.toFixed(0)}-${c.bottom.toFixed(0)}`).join(', ')}`);
    for (const c of cards) if (c.over > 1 && c.overflow === 'visible') failures.push(`${name}: the ${c.label} card's content is ${c.over} px taller than the card`);
    for (const [i, a] of cards.entries())
      for (const b of cards.slice(i + 1))
        if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5)
          failures.push(`${name}: the ${a.label} and ${b.label} cards overlap`);
  };
  for (const [w, h] of [[844, 390], [932, 430]] as const) {
    await page.send('Page.navigate', { url: 'about:blank' });
    await open('strength', w, h, true, fullUrl);
    await cardsApart(`Strength opened at ${w}x${h}`);
    await openAfresh('strength');
    await turn(w, h);
    await cardsApart(`Strength turned to ${w}x${h}`);
    await turn(390, 844);
    await turn(w, h);
    await cardsApart(`Strength turned back and forth at ${w}x${h}`);
    await turn(390, 844);
    await cardsApart(`Strength turned upright from ${w}x${h}`);
  }

  // The workout types answer late, so Strength's and Cardio's tabs come after Body's and push it along.
  await page.send('Page.enable');
  const { identifier } = await page.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', {
    source: `{
      const now = window.fetch;
      window.fetch = async (...args) => {
        if (String(args[0]?.url ?? args[0]).includes('/api/workout-types')) {
          await new Promise((ok) => setTimeout(ok, 1500));
          window.tabsBefore = document.querySelectorAll('.tab').length;
        }
        return now(...args);
      };
    }`,
  });
  await openAfresh('body');
  await tabInView('Body with late tabs', 'body');
  const early = await page.evaluate<number | undefined>('window.tabsBefore');
  if (!early || early >= PAGES.length) failures.push(`Body with late tabs: ${early} tabs before the workout types answered, so late tabs are not checked`);
  await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });

  for (const l of lines) console.log(l);
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(failures.length === 0 ? 'fit: ok' : 'fit: failed');
  return failures.length === 0 ? 0 : 1;
}

let code = 1;
try {
  code = await main();
} catch (err) {
  console.error(err);
} finally {
  for (const undo of cleanups.reverse()) {
    try {
      await undo();
    } catch {
      // Cleaning up never hides the result.
    }
  }
}
process.exit(code);
