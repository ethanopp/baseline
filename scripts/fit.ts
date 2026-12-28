// `bun run fit`: whether the Cardio page fits one screen, measured offline in headless Chromium.
// Builds the UI, seeds the fit fixture (src/server/analytics/cardio.fixture.ts) into a scratch
// database, serves both on a free local port with every vendor call refused, and drives the
// system's Chromium ($CHROMIUM, else chromium, chromium-browser or google-chrome) over the DevTools
// protocol. Fails when the page scrolls down at 1440x900, for All or for one type, or sideways on a
// 390 px phone. `--shots=DIR` also saves a screenshot of each view there.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECTED, NOW, seedCardio } from '../src/server/analytics/cardio.fixture';
import { createApp } from '../src/server/app';
import { openDb } from '../src/server/db';
import { ONE_SCREEN } from '../src/web/layout';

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

/** The page has every card loaded: the strip shown and nothing still loading. */
const LOADED = `!!document.querySelector('.cardio-strip') && !document.querySelector('[aria-busy="true"]')`;

type Measure = { width: number; height: number; scrollWidth: number; scrollHeight: number; rows: Record<string, number> };

async function measure(page: Page, name: string): Promise<Measure> {
  // A moment for the charts to take their measured width.
  await Bun.sleep(400);
  const m = await page.evaluate<Measure>(`(() => {
    const h = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? 0);
    return {
      width: innerWidth,
      height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      rows: { page: h('main'), header: h('.topbar') + h('nav'), filter: h('.cardio-filter'), strip: h('.cardio-strip'), middle: h('.cardio-middle'), bottom: h('.cardio-bottom') },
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

  const open = async (width: number, height: number, mobile: boolean) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await page.send('Page.navigate', { url: `${server.url}#cardio` });
    await until(page, 'the Cardio page', LOADED);
  };

  console.log(`Cardio page on the fit fixture (${CONNECTED.join(', ')}), server time ${NOW.toISOString()}`);
  const lines: string[] = [];
  const failures: string[] = [];
  const report = (name: string, m: Measure, check: 'height' | 'width' | null) => {
    const rows = Object.entries(m.rows).map(([k, v]) => `${k} ${v}`).join(', ');
    lines.push(`${name.padEnd(22)} viewport ${m.width}x${m.height}  scroll ${m.scrollWidth}x${m.scrollHeight}  (${rows})`);
    if (check === 'height' && m.scrollHeight > m.height) failures.push(`${name}: scrolls down by ${m.scrollHeight - m.height} px`);
    if (m.scrollWidth > m.width) failures.push(`${name}: scrolls sideways by ${m.scrollWidth - m.width} px`);
  };

  await open(ONE_SCREEN.width, ONE_SCREEN.height, false);
  report('1440x900 All', await measure(page, '1440x900-all'), 'height');
  const type = await page.evaluate<string>(`(() => {
    const b = document.querySelectorAll('.cardio-filter button')[1];
    b.click();
    return b.textContent;
  })()`);
  await until(page, `the ${type} filter`, `${LOADED} && document.querySelectorAll('.cardio-filter button')[1].getAttribute('aria-pressed') === 'true'`);
  report(`1440x900 ${type}`, await measure(page, `1440x900-${type}`), 'height');

  await open(390, 844, true);
  report('390x844 phone', await measure(page, '390x844-phone'), 'width');

  // For the record, not checked: a smaller computer screen scrolls down, a bigger one grows.
  await open(1280, 720, false);
  report('1280x720 (info)', await measure(page, '1280x720'), null);
  await open(1920, 1080, false);
  report('1920x1080 (info)', await measure(page, '1920x1080'), null);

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
