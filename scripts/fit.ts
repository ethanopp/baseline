// `bun run fit`: whether the Cardio page and the Overview fit the screen, measured offline in
// headless Chromium. Builds the UI, seeds the fit fixture (src/server/analytics/cardio.fixture.ts)
// into a scratch database, serves both on a free local port with every vendor call refused, and
// drives the system's Chromium ($CHROMIUM, else chromium, chromium-browser or google-chrome) over the
// DevTools protocol. Fails when the Cardio page scrolls down at 1440x900, for All or for one type;
// when the Overview scrolls down at 1440x900 or 2000x1650, or at 2000x1650 is narrower than the
// window or leaves its bottom empty; when either page scrolls sideways on a 390 px phone; when a
// chart's drawing is not as wide as the chart; when hovering the Overview's cardio chart shows no
// values; or when the heatmap has no January label. `--shots=DIR` also saves a screenshot of each view there.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECTED, NOW, seedCardio } from '../src/server/analytics/cardio.fixture';
import { createApp } from '../src/server/app';
import { openDb } from '../src/server/db';
import { LARGE_SCREEN, ONE_SCREEN } from '../src/web/layout';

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
const NOT_BUSY = `!document.querySelector('[aria-busy="true"]')`;
const LOADED = {
  cardio: `!!document.querySelector('.cardio-strip') && ${NOT_BUSY}`,
  overview: `!!document.querySelector('.heatmap') && !!document.querySelector('.cardio-chart') && ${NOT_BUSY}`,
} as const;

/** Rows measured on each page, by selector, for the report. */
const ROWS: Record<keyof typeof LOADED, Record<string, string>> = {
  cardio: { filter: '.cardio-filter', strip: '.cardio-strip', middle: '.cardio-middle', bottom: '.cardio-bottom' },
  overview: { kpis: '.kpis', activity: '.heatmap', pair: '.overview > .card-pair' },
};

type Measure = {
  width: number;
  height: number;
  scrollWidth: number;
  scrollHeight: number;
  rows: Record<string, number>;
  mainWidth: number;
  /** The bottom of the Overview's last row, in px from the top of the page. */
  pairBottom: number;
  /** Charts whose drawing (viewBox) is not as wide as the chart is drawn, by more than 1 px. */
  letterboxed: string[];
};

async function measure(page: Page, name: string, rows: Record<string, string>): Promise<Measure> {
  // A moment for the charts to take their measured width.
  await Bun.sleep(400);
  const m = await page.evaluate<Measure>(`(() => {
    const h = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? 0);
    const rows = ${JSON.stringify(rows)};
    return {
      width: innerWidth,
      height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      rows: { page: h('main'), header: h('.topbar') + h('nav'), ...Object.fromEntries(Object.entries(rows).map(([k, sel]) => [k, h(sel)])) },
      mainWidth: Math.round(document.querySelector('main').getBoundingClientRect().width),
      pairBottom: Math.round((document.querySelector('.overview > .card-pair')?.getBoundingClientRect().bottom ?? 0) + scrollY),
      letterboxed: [...document.querySelectorAll('svg.cardio-chart, svg.trend-chart')].flatMap((svg) => {
        const drawn = svg.getBoundingClientRect().width;
        const box = svg.viewBox.baseVal.width;
        return Math.abs(drawn - box) > 1 ? [svg.getAttribute('class') + ' ' + Math.round(box) + ' in ' + Math.round(drawn)] : [];
      }),
    };
  })()`);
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

  const db = openDb(join(scratch, 'data'));
  cleanups.push(() => db.close());
  seedCardio(db);
  const refuse = (async () => {
    throw new Error('the fit check makes no network calls');
  }) as unknown as typeof fetch;
  const app = createApp({ db, env: {}, fetch: refuse, now: () => NOW, sleep: async () => {} }, { staticDir: outDir });
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  cleanups.push(() => server.stop(true));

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

  let current: keyof typeof LOADED = 'cardio';
  const open = async (view: keyof typeof LOADED, width: number, height: number, mobile: boolean) => {
    current = view;
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await page.send('Page.navigate', { url: `${server.url}#${view}` });
    await until(page, `the ${view} page`, LOADED[view]);
  };
  const shot = (name: string) => measure(page, `${current}-${name}`, ROWS[current]);

  console.log(`Cardio page and Overview on the fit fixture (${CONNECTED.join(', ')}), server time ${NOW.toISOString()}`);
  const lines: string[] = [];
  const failures: string[] = [];
  const report = (name: string, m: Measure, check: 'height' | 'width' | null) => {
    const rows = Object.entries(m.rows).map(([k, v]) => `${k} ${v}`).join(', ');
    lines.push(`${name.padEnd(30)} viewport ${m.width}x${m.height}  scroll ${m.scrollWidth}x${m.scrollHeight}  (${rows})`);
    if (check === 'height' && m.scrollHeight > m.height) failures.push(`${name}: scrolls down by ${m.scrollHeight - m.height} px`);
    if (m.scrollWidth > m.width) failures.push(`${name}: scrolls sideways by ${m.scrollWidth - m.width} px`);
    for (const chart of m.letterboxed) failures.push(`${name}: chart drawn narrower or wider than its box (${chart})`);
  };

  await open('cardio', ONE_SCREEN.width, ONE_SCREEN.height, false);
  report('Cardio 1440x900 All', await shot('1440x900-all'), 'height');
  const type = await page.evaluate<string>(`(() => {
    const b = document.querySelectorAll('.cardio-filter button')[1];
    b.click();
    return b.textContent;
  })()`);
  await until(page, `the ${type} filter`, `${LOADED.cardio} && document.querySelectorAll('.cardio-filter button')[1].getAttribute('aria-pressed') === 'true'`);
  report(`Cardio 1440x900 ${type}`, await shot(`1440x900-${type}`), 'height');

  await open('cardio', 390, 844, true);
  report('Cardio 390x844 phone', await shot('390x844-phone'), 'width');

  // For the record, not checked: a smaller computer screen scrolls down, a bigger one grows.
  await open('cardio', 1280, 720, false);
  report('Cardio 1280x720 (info)', await shot('1280x720'), null);
  await open('cardio', 1920, 1080, false);
  report('Cardio 1920x1080 (info)', await shot('1920x1080'), null);

  await open('overview', ONE_SCREEN.width, ONE_SCREEN.height, false);
  report('Overview 1440x900', await shot('1440x900'), 'height');
  const months = await page.evaluate<string[]>(`[...document.querySelectorAll('.heatmap-month')].map((m) => m.textContent)`);
  if (!months.includes('Jan')) failures.push(`Overview: the heatmap's months have no Jan (${months.filter(Boolean).join(' ')})`);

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
  if (large.height - large.pairBottom > 40)
    failures.push(`Overview at ${large.width}x${large.height}: ${large.height - large.pairBottom} px empty under the last row`);

  await open('overview', 390, 844, true);
  report('Overview 390x844 phone', await shot('390x844-phone'), 'width');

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
