import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db';
import { resolvedWeights } from './analytics/measures';
import { ADAPTERS, type SourceAdapter, type SourceContext, type SourceId } from './sources';
import { withingsAdapter } from './sources/withings';
import { FAKE_WITHINGS_ENV, fakeWithings } from './sources/withings.fake';
import { ouraAdapter } from './sources/oura';
import { FAKE_OURA_ENV, fakeOura } from './sources/oura.fake';
import { tonalAdapter } from './sources/tonal';
import { FAKE_TONAL_PASSWORD, FAKE_TONAL_USERNAME, fakeTonal } from './sources/tonal.fake';
import { pelotonAdapter } from './sources/peloton';
import { FAKE_PELOTON_PASSWORD, FAKE_PELOTON_USERNAME, fakePeloton } from './sources/peloton.fake';
import { sourceStatuses } from './sources';
import { isSyncing, startScheduler, syncAll, syncIntervalMs, syncSource } from './sync';

const dirs: string[] = [];
const cleanups: (() => unknown)[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-sync-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const undo of cleanups.splice(0).reverse()) await undo();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function context(): SourceContext {
  return { db: openDb(tempDir()), env: FAKE_WITHINGS_ENV, fetch: fakeWithings().fetch, now: () => new Date(), sleep: async () => {} };
}

/** Stand in a test adapter for a source that has none yet, connected. */
function useAdapter(ctx: SourceContext, id: SourceId, sync: SourceAdapter['sync']): void {
  const before = ADAPTERS[id];
  ADAPTERS[id] = { ...withingsAdapter, id, requiredEnv: [], sync };
  cleanups.push(() => {
    ADAPTERS[id] = before;
  });
  ctx.db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(id, new Date().toISOString());
}

const runs = (ctx: SourceContext) =>
  ctx.db.query('SELECT source, ok, message FROM sync_runs ORDER BY id').all() as {
    source: string;
    ok: number;
    message: string | null;
  }[];

async function waitFor(check: () => boolean, ms = 5_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting');
    await Bun.sleep(10);
  }
}

describe('syncSource and syncAll', () => {
  test('a throwing adapter is recorded as failed and the next source still syncs', async () => {
    const ctx = context();
    useAdapter(ctx, 'oura', async () => {
      throw new Error('Oura: HTTP 503');
    });
    useAdapter(ctx, 'tonal', async () => ({ message: null }));
    await syncAll(ctx);
    expect(runs(ctx)).toEqual([
      { source: 'oura', ok: 0, message: 'Oura: HTTP 503' },
      { source: 'tonal', ok: 1, message: null },
    ]);
  });

  test("a part that failed while the rest was stored shows on the source's status, and the run still counts as a success", async () => {
    const ctx = context();
    let error: string | null = 'muscle readiness: Tonal: HTTP 500';
    useAdapter(ctx, 'tonal', async () => ({ message: null, error }));
    await syncSource(ctx, 'tonal');
    expect(runs(ctx)).toEqual([{ source: 'tonal', ok: 1, message: null }]);
    const tonal = () => sourceStatuses(ctx.db, ctx.env).find((s) => s.id === 'tonal');
    expect(tonal()?.lastError).toBe('muscle readiness: Tonal: HTTP 500');
    expect(tonal()?.lastSuccessfulSyncAt).not.toBeNull();

    error = null;
    await syncSource(ctx, 'tonal');
    expect(tonal()?.lastError).toBeNull();
  });

  test('a source that is not connected or lacks its variables is not synced', async () => {
    const ctx = context();
    await syncSource(ctx, 'withings');
    await syncSource({ ...ctx, env: {} }, 'withings');
    expect(runs(ctx)).toEqual([]);
  });

  test('a second request during a run joins it instead of starting another', async () => {
    const ctx = context();
    let release = () => {};
    let calls = 0;
    useAdapter(ctx, 'oura', () => {
      calls++;
      return new Promise((resolve) => {
        release = () => resolve({ message: null });
      });
    });
    const first = syncSource(ctx, 'oura');
    const second = syncSource(ctx, 'oura');
    expect(second).toBe(first);
    await Bun.sleep(0);
    release();
    await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(runs(ctx)).toHaveLength(1);
  });

  test('a source counts as syncing from the call until its run settles', async () => {
    const ctx = context();
    let release = () => {};
    useAdapter(ctx, 'oura', () => new Promise((resolve) => (release = () => resolve({ message: null }))));
    const run = syncSource(ctx, 'oura');
    expect(isSyncing('oura')).toBe(true);
    await Bun.sleep(0);
    expect(isSyncing('oura')).toBe(true);
    release();
    await run;
    expect(isSyncing('oura')).toBe(false);

    const skipped = syncSource(ctx, 'withings');
    expect(isSyncing('withings')).toBe(true);
    await skipped;
    expect(isSyncing('withings')).toBe(false);
  });
});

describe('schedule', () => {
  test('SYNC_INTERVAL_MINUTES defaults to 6 hours; a bad value falls back with a warning', () => {
    const warn = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args: unknown[]) => warnings.push(args);
    try {
      expect(syncIntervalMs({})).toBe(6 * 3_600_000);
      expect(syncIntervalMs({ SYNC_INTERVAL_MINUTES: '1' })).toBe(60_000);
      expect(syncIntervalMs({ SYNC_INTERVAL_MINUTES: '0.5' })).toBe(30_000);
      expect(warnings).toHaveLength(0);
      expect(syncIntervalMs({ SYNC_INTERVAL_MINUTES: 'hourly' })).toBe(6 * 3_600_000);
      expect(syncIntervalMs({ SYNC_INTERVAL_MINUTES: '-5' })).toBe(6 * 3_600_000);
      expect(warnings).toHaveLength(2);
    } finally {
      console.warn = warn;
    }
  });

  test('a new Withings reading is stored on schedule, with no manual sync', async () => {
    const fake = fakeWithings();
    const ctx: SourceContext = { ...context(), fetch: fake.fetch };
    await withingsAdapter.connect.completeConnect(ctx, new URLSearchParams({ code: 'good-code' }));
    const stop = startScheduler(ctx, 50);
    cleanups.push(stop);

    await waitFor(() => runs(ctx).length >= 1);
    expect(runs(ctx)[0]).toMatchObject({ source: 'withings', ok: 1 });
    fake.addMeasure(91_000);
    await waitFor(() => resolvedWeights(ctx.db, 1)[0]?.kg === 91);
  });

  test('a failing Peloton shows its error while Withings, Oura and Tonal still sync on schedule', async () => {
    const fakes = { withings: fakeWithings(), oura: fakeOura(), tonal: fakeTonal(), peloton: fakePeloton() };
    // One fetch for the four vendors, routed by host, as SourceContext has one fetch.
    const route = (input: string | URL | Request, init?: RequestInit) => {
      const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
      const fake = host.includes('tonal')
        ? fakes.tonal
        : host.endsWith('onepeloton.com')
          ? fakes.peloton
          : host.endsWith('ouraring.com')
            ? fakes.oura
            : fakes.withings;
      return fake.fetch(input, init);
    };
    const ctx: SourceContext = { ...context(), env: { ...FAKE_WITHINGS_ENV, ...FAKE_OURA_ENV }, fetch: route as typeof fetch };
    await withingsAdapter.connect.completeConnect(ctx, new URLSearchParams({ code: 'good-code' }));
    await ouraAdapter.connect.completeConnect(ctx, new URLSearchParams({ code: 'good-code' }));
    await tonalAdapter.connect.connectWithCredentials(ctx, { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD });
    await pelotonAdapter.connect.connectWithCredentials(ctx, { username: FAKE_PELOTON_USERNAME, password: FAKE_PELOTON_PASSWORD });
    fakes.peloton.state.errorsEverything = true;

    cleanups.push(startScheduler(ctx, 50));
    await waitFor(() => runs(ctx).length >= 4);
    expect(runs(ctx).slice(0, 4)).toEqual([
      expect.objectContaining({ source: 'withings', ok: 1 }),
      expect.objectContaining({ source: 'oura', ok: 1 }),
      expect.objectContaining({ source: 'tonal', ok: 1 }),
      { source: 'peloton', ok: 0, message: 'Peloton: HTTP 503 (/api/me)' },
    ]);
    expect(sourceStatuses(ctx.db, ctx.env).map((s) => [s.id, s.lastError])).toEqual([
      ['withings', null],
      ['oura', null],
      ['tonal', null],
      ['peloton', 'Peloton: HTTP 503 (/api/me)'],
    ]);
  });
});
