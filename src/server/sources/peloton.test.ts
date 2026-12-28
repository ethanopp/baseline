import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countedWorkouts } from '../analytics/workout-records';
import { workoutHistory } from '../analytics/workouts';
import { createApp } from '../app';
import { openDb, readCursor } from '../db';
import { syncSource } from '../sync';
import { type SourceContext, sourceStatuses } from './index';
import { PAGE_SIZE, PAUSE_MS, pelotonAdapter, performanceMetrics } from './peloton';
import {
  FAKE_PELOTON_PASSWORD,
  FAKE_PELOTON_USER_ID,
  FAKE_PELOTON_USERNAME,
  FAKE_STRENGTH_SCORE,
  type FakePelotonOptions,
  fakePeloton,
} from './peloton.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-peloton-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const CREDS = { username: FAKE_PELOTON_USERNAME, password: FAKE_PELOTON_PASSWORD };

function setup(opts: FakePelotonOptions = {}) {
  const fake = fakePeloton(opts);
  const sleeps: number[] = [];
  const ctx: SourceContext = {
    db: openDb(tempDir()),
    env: {},
    fetch: fake.fetch,
    now: () => NOW,
    sleep: async (ms) => void sleeps.push(ms),
  };
  return { ctx, fake, sleeps };
}

async function connected(opts: FakePelotonOptions = {}) {
  const s = setup(opts);
  await pelotonAdapter.connect.connectWithCredentials(s.ctx, CREDS);
  return s;
}

const count = (ctx: SourceContext, sql: string) => (ctx.db.query(sql).get() as { n: number }).n;
const rawCount = (ctx: SourceContext, kind: string) =>
  count(ctx, `SELECT count(*) AS n FROM raw_records WHERE source = 'peloton' AND kind = '${kind}'`);
const raw = (ctx: SourceContext, kind: string, id: string) =>
  JSON.parse(
    (
      ctx.db
        .query("SELECT payload FROM raw_records WHERE source = 'peloton' AND kind = ? AND vendor_id = ?")
        .get(kind, id) as { payload: string }
    ).payload,
  );
const lastRun = (ctx: SourceContext) =>
  ctx.db.query('SELECT ok, message FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { ok: number; message: string | null };
const status = (ctx: SourceContext) => sourceStatuses(ctx.db, {}).find((s) => s.id === 'peloton');
/** Every stored Peloton row, so two databases can be compared whole. */
const everything = (ctx: SourceContext) => ({
  raw: ctx.db.query("SELECT kind, vendor_id, payload FROM raw_records WHERE source = 'peloton' ORDER BY kind, vendor_id").all(),
  workouts: ctx.db.query('SELECT * FROM workout_summaries ORDER BY vendor_id').all(),
});
/** A long history is two stored records per workout, each saved as it arrives. */
const LONG = 30_000;
const RECONNECT = 'Peloton no longer accepts the saved sign-in; reconnect Peloton in Settings';

describe('connecting', () => {
  test('the password signs in with one token call; the refresh token and Peloton user id are kept', async () => {
    const { ctx, fake } = await connected();
    expect(ctx.db.query('SELECT source, refresh_token, expires_at, vendor_user_id FROM connections').get()).toEqual({
      source: 'peloton',
      refresh_token: 'peloton-refresh-1',
      expires_at: '2026-06-17T12:00:00.000Z',
      vendor_user_id: FAKE_PELOTON_USER_ID,
    });
    expect(fake.state.calls.map((c) => c.query.grant_type ?? c.path)).toEqual(['password']);
  });

  test('a wrong password is tried once, says so in plain words and stores nothing', async () => {
    const { ctx, fake } = setup();
    const err = await pelotonAdapter.connect
      .connectWithCredentials(ctx, { username: FAKE_PELOTON_USERNAME, password: 'hunter2-wrong' })
      .catch((e: Error) => e);
    expect((err as Error).message).toBe("Peloton didn't accept that email and password; check them and try again");
    expect(fake.state.tokenCalls).toBe(1);
    expect(count(ctx, 'SELECT count(*) AS n FROM connections')).toBe(0);
  });

  test('a sign-in rate limit is tried once and says to wait', async () => {
    const { ctx, fake } = setup({ signInRateLimited: true });
    await expect(pelotonAdapter.connect.connectWithCredentials(ctx, CREDS)).rejects.toThrow(
      'Peloton is limiting sign-ins; wait a few minutes before trying again',
    );
    expect(fake.state.tokenCalls).toBe(1);
  });

  test('a network failure gives a fixed message, never the error it caught', async () => {
    const { ctx } = setup();
    ctx.fetch = (async () => {
      throw new Error(`could not send ${JSON.stringify(CREDS)}`);
    }) as unknown as typeof fetch;
    await expect(pelotonAdapter.connect.connectWithCredentials(ctx, CREDS)).rejects.toThrow(/^Peloton could not be reached$/);
  });

  test('Peloton is offered with no variables, through a credentials form with an unofficial notice', () => {
    const peloton = status(setup().ctx);
    expect(peloton).toMatchObject({ available: true, missingEnv: [], connect: { kind: 'credentials' } });
    expect(peloton?.connect?.kind === 'credentials' && peloton.connect.notice).toContain('unofficial');
  });
});

describe('sync', () => {
  test('stores every kind as received', async () => {
    const { ctx, fake } = await connected();
    expect(await pelotonAdapter.sync(ctx)).toEqual({ message: null });
    expect(
      Object.fromEntries(
        ['user', 'settings', 'overview', 'workout', 'workout_detail', 'performance_graph', 'ride_details'].map((k) => [
          k,
          rawCount(ctx, k),
        ]),
      ),
    ).toEqual({ user: 1, settings: 1, overview: 1, workout: 6, workout_detail: 6, performance_graph: 6, ride_details: 6 });
    expect(raw(ctx, 'workout', 'wo-0000')).toEqual(fake.state.workouts[0] as object);
    expect(raw(ctx, 'user', FAKE_PELOTON_USER_ID)).toMatchObject({ birthday: 631_152_000, customized_max_heart_rate: 182 });
    expect(raw(ctx, 'performance_graph', 'wo-0000').metrics.map((m: { slug: string }) => m.slug)).toEqual([
      'output',
      'cadence',
      'resistance',
      'heart_rate',
    ]);
    // Every list call asks for the class and instructor, newest first.
    expect(fake.listCalls()[0]?.query).toEqual({ joins: 'ride,ride.instructor', limit: '100', page: '0', sort_by: '-created' });
  });

  test('pages through a long history, and a second sync leaves the same rows and fetches nothing per workout again', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE * 2 + 5 });
    await pelotonAdapter.sync(ctx);
    expect(fake.listCalls().map((c) => c.query.page)).toEqual(['0', '1', '2']);
    expect(rawCount(ctx, 'workout')).toBe(205);
    expect(readCursor(ctx.db, 'peloton', 'workout')).toEqual({ offset: 0, complete: true, reconciledAt: NOW.toISOString() });
    const first = everything(ctx);

    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    expect(everything(ctx)).toEqual(first);
    expect(fake.listCalls().map((c) => c.query.page)).toEqual(['0']);
    expect(fake.perWorkoutCalls()).toEqual([]);
  }, LONG);

  test('a new workout is picked up from the newest page', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE + 5 });
    await pelotonAdapter.sync(ctx);
    fake.addWorkout();
    await pelotonAdapter.sync(ctx);
    expect(rawCount(ctx, 'workout')).toBe(PAGE_SIZE + 6);
    expect(rawCount(ctx, 'workout_detail')).toBe(PAGE_SIZE + 6);
  });

  test('a list walk stopped part way resumes at its saved page', async () => {
    // me, settings, overview and two pages before Peloton fails.
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE * 2 + 5, failAfter: 5 });
    await expect(pelotonAdapter.sync(ctx)).rejects.toThrow('Peloton: HTTP 500 (/api/user/{userId}/workouts)');
    expect(readCursor(ctx.db, 'peloton', 'workout')).toEqual({ offset: 200, complete: false });

    fake.state.failAfter = undefined;
    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    expect(fake.listCalls()[0]?.query.page).toBe('2');
    expect(rawCount(ctx, 'performance_graph')).toBe(205);
  }, LONG);

  test('details and graphs stopped part way are not fetched again', async () => {
    // me, settings, overview, the list, then three details before Peloton fails.
    const { ctx, fake } = await connected({ failAfter: 7 });
    await expect(pelotonAdapter.sync(ctx)).rejects.toThrow('Peloton: HTTP 500 (/api/workout/{workoutId})');
    // Newest first, so the three newest are stored.
    expect(ctx.db.query("SELECT vendor_id FROM raw_records WHERE kind = 'workout_detail' ORDER BY vendor_id").all()).toEqual([
      { vendor_id: 'wo-0000' },
      { vendor_id: 'wo-0001' },
      { vendor_id: 'wo-0002' },
    ]);

    fake.state.failAfter = undefined;
    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    const details = fake.perWorkoutCalls().filter((c) => !c.path.endsWith('/performance_graph'));
    expect(details.map((c) => c.path)).toEqual(['/api/workout/wo-0003', '/api/workout/wo-0004', '/api/workout/wo-0005']);
    expect(fake.perWorkoutCalls().filter((c) => c.path.endsWith('/performance_graph'))).toHaveLength(6);

    const clean = await connected();
    await pelotonAdapter.sync(clean.ctx);
    expect(everything(ctx)).toEqual(everything(clean.ctx));
  });

  test('a rate limit fails the run with a resume message and keeps the checkpoint', async () => {
    const { ctx } = await connected({ workouts: PAGE_SIZE + 1, rateLimitAfter: 4 });
    await syncSource(ctx, 'peloton');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: 'Peloton rate limit reached; the sync resumes where it stopped next time' });
    expect(readCursor(ctx.db, 'peloton', 'workout')).toEqual({ offset: 100, complete: false });
  });

  test('a workout under way gets no details until it is complete', async () => {
    const { ctx, fake } = await connected({ inProgressNewest: true });
    await pelotonAdapter.sync(ctx);
    expect(fake.perWorkoutCalls().some((c) => c.path.includes('wo-0000'))).toBe(false);
    expect(count(ctx, "SELECT count(*) AS n FROM workout_summaries WHERE vendor_id = 'wo-0000'")).toBe(0);

    fake.completeNewest();
    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    expect(fake.perWorkoutCalls().map((c) => c.path)).toEqual(['/api/workout/wo-0000', '/api/workout/wo-0000/performance_graph']);
    expect(count(ctx, "SELECT count(*) AS n FROM workout_summaries WHERE vendor_id = 'wo-0000'")).toBe(1);
  });

  test('waits between API calls: once before each call after the first', async () => {
    const { ctx, fake, sleeps } = await connected();
    await pelotonAdapter.sync(ctx);
    expect(fake.state.dataCalls).toBe(22);
    expect(sleeps).toEqual(Array(21).fill(PAUSE_MS));
  });
});

describe('workouts deleted on Peloton', () => {
  /** A Peloton set up with a clock that can be moved forward. */
  async function clocked(opts: FakePelotonOptions) {
    const s = await connected(opts);
    let now = NOW;
    s.ctx.now = () => now;
    return { ...s, later: (hours: number) => void (now = new Date(now.getTime() + hours * 3_600_000)) };
  }
  const counted = (ctx: SourceContext) => {
    const w = countedWorkouts(ctx.db, ['peloton']);
    return ctx.db
      .query<{ id: string }, string[]>(`SELECT id FROM ${w.sql} w`)
      .all(...w.params)
      .map((r) => r.id);
  };
  const shown = (ctx: SourceContext) =>
    workoutHistory(ctx.db, ['peloton'], NOW, { type: null, source: null, limit: 1000 }).workouts.map((w) => w.id);

  test('a day after deleting 2 and adding 1, the deleted ones neither count nor show', async () => {
    const { ctx, fake, later } = await clocked({ workouts: PAGE_SIZE + 5 });
    await pelotonAdapter.sync(ctx);
    const before = counted(ctx);
    const deleted = ['wo-0010', 'wo-0103'];
    for (const id of deleted) expect(before).toContain(`peloton:${id}`);
    fake.deleteWorkouts(deleted);
    fake.addWorkout();
    later(21);
    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    expect(fake.listCalls().map((c) => c.query.page)).toEqual(['0', '1']);
    expect(counted(ctx)).toHaveLength(before.length - 2 + 1);
    for (const id of deleted) {
      expect(counted(ctx)).not.toContain(`peloton:${id}`);
      expect(shown(ctx)).not.toContain(`peloton:${id}`);
    }
  }, LONG);

  test('a daily read that fails part way hides nothing', async () => {
    const { ctx, fake, later } = await clocked({ workouts: PAGE_SIZE + 5 });
    await pelotonAdapter.sync(ctx);
    const before = counted(ctx);
    fake.deleteWorkouts(['wo-0010']);
    later(21);
    // me, settings, overview and the first page, then Peloton fails.
    fake.state.failAfter = fake.state.dataCalls + 4;
    await expect(pelotonAdapter.sync(ctx)).rejects.toThrow('Peloton: HTTP 500 (/api/user/{userId}/workouts)');
    expect(counted(ctx)).toEqual(before);
  }, LONG);
});

describe('tokens', () => {
  test('a token Peloton stops accepting is refreshed once; the refresh token it did not rotate is kept', async () => {
    const { ctx, fake } = await connected();
    fake.expireAccess();
    expect(await pelotonAdapter.sync(ctx)).toEqual({ message: null });
    expect(ctx.db.query('SELECT access_token, refresh_token FROM connections').get()).toEqual({
      access_token: fake.state.accessToken,
      refresh_token: 'peloton-refresh-1',
    });
    expect(fake.state.tokenCalls).toBe(2);
  });

  test('a refused refresh asks to reconnect, keeps the connection, and later runs call Peloton no more', async () => {
    const { ctx, fake } = await connected({ refreshRejects: true });
    fake.expireAccess();
    await syncSource(ctx, 'peloton');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: RECONNECT });
    expect(status(ctx)).toMatchObject({ connected: true, lastError: RECONNECT });

    fake.state.calls.length = 0;
    await syncSource(ctx, 'peloton');
    expect(fake.state.calls).toEqual([]);
    expect(status(ctx)).toMatchObject({ connected: true, lastError: 'Peloton has no saved token; connect again' });
  });
});

describe('common records', () => {
  test('each completed workout writes one common record from the list, its details and its graph', async () => {
    const { ctx } = await connected();
    await pelotonAdapter.sync(ctx);
    const rows = ctx.db
      .query(
        'SELECT vendor_id, started_at, ended_at, kind, workout_type, name, duration_s, calories, distance_m, avg_hr, max_hr, output, effort, hr_series FROM workout_summaries ORDER BY vendor_id',
      )
      .all();
    expect(rows).toEqual([
      {
        vendor_id: 'wo-0000',
        started_at: '2026-06-14T07:00:00.000Z',
        ended_at: '2026-06-14T07:30:00.000Z',
        kind: 'cycling',
        workout_type: 'cardio',
        name: '30 min Climb Ride',
        duration_s: 1800,
        calories: 420,
        distance_m: expect.closeTo(10.5 * 1609.344, 6),
        avg_hr: 148,
        max_hr: 171,
        // From the detail's total work, in kJ.
        output: expect.closeTo(312.4567, 6),
        effort: 58.4,
        hr_series: '[[0,120],[5,140],[10,160],[15,171]]',
      },
      expect.objectContaining({ vendor_id: 'wo-0001', kind: 'strength', workout_type: 'strength', name: '20 min Upper Body Strength', output: null, distance_m: null }),
      // From the graph's total output when the workout has no total work; distance in km.
      expect.objectContaining({ vendor_id: 'wo-0002', kind: 'running', workout_type: 'cardio', output: 312, distance_m: 10_500 }),
      // A start backed out of ends at its start: it ran for 0 s of the class's 600.
      expect.objectContaining({ vendor_id: 'wo-0003', kind: 'yoga', workout_type: 'other', duration_s: 0 }),
      expect.objectContaining({ vendor_id: 'wo-0004', kind: 'caesar', workout_type: 'cardio' }),
      expect.objectContaining({ vendor_id: 'wo-0005', kind: 'bike_bootcamp', workout_type: 'cardio' }),
    ]);
    expect(count(ctx, 'SELECT count(*) AS n FROM workout_sets')).toBe(0);
    expect(count(ctx, 'SELECT count(*) AS n FROM strength_sets')).toBe(0);
  });
});

describe('time run and planned length', () => {
  const stored = (ctx: SourceContext) =>
    ctx.db
      .query("SELECT started_at, ended_at, duration_s, planned_s FROM workout_summaries WHERE vendor_id = 'wo-0003'")
      .get() as { started_at: string; ended_at: string; duration_s: number; planned_s: number };

  test("a start backed out of keeps its end at its start, 0 s run, and the class's length as planned", async () => {
    const { ctx } = await connected();
    await pelotonAdapter.sync(ctx);
    const row = stored(ctx);
    expect(row.ended_at).toBe(row.started_at);
    expect([row.duration_s, row.planned_s]).toEqual([0, 600]);
  });

  test('a class titled warm up is stored as a warm-up', async () => {
    const { ctx, fake } = await connected();
    (fake.state.workouts[0] as { ride: { title: string } }).ride.title = '5 min Warm Up Ride';
    await pelotonAdapter.sync(ctx);
    expect(ctx.db.query("SELECT workout_type FROM workout_summaries WHERE vendor_id = 'wo-0000'").get()).toEqual({
      workout_type: 'warmup',
    });
  });

  test('a start that ran 52 s stores 52 s, never the planned length', async () => {
    const { ctx, fake } = await connected();
    const w = fake.state.workouts[3] as { start_time: number; end_time: number };
    w.end_time = w.start_time + 52;
    await pelotonAdapter.sync(ctx);
    expect([stored(ctx).duration_s, stored(ctx).planned_s]).toEqual([52, 600]);
  });
});

describe('performance metrics', () => {
  const metric = (slug: string, values: unknown[]) => ({ slug, values });
  const graphOf = (...metrics: unknown[]) => ({ seconds_since_pedaling_start: [0, 5, 10], metrics });

  test('each charted metric the graph reports, in chart order, paired with the time axis; other slugs are ignored', () => {
    const g = graphOf(
      metric('heart_rate', [120, 130, 140]),
      metric('speed', [20, 21, 22]),
      metric('resistance', [40, 45, 50]),
      metric('cadence', [80, 85, 90]),
      metric('output', [150, 170, 180]),
    );
    expect(performanceMetrics(g)).toEqual([
      { slug: 'output', points: [[0, 150], [5, 170], [10, 180]] },
      { slug: 'cadence', points: [[0, 80], [5, 85], [10, 90]] },
      { slug: 'resistance', points: [[0, 40], [5, 45], [10, 50]] },
      { slug: 'heart_rate', points: [[0, 120], [5, 130], [10, 140]] },
    ]);
  });

  test('a strength class with heart rate only gives heart rate only', () => {
    expect(performanceMetrics(graphOf(metric('heart_rate', [100, 110, 120]))).map((m) => m.slug)).toEqual(['heart_rate']);
  });

  test('a heart rate of 0 is no reading; an output of 0 is coasting and kept', () => {
    const [output, hr] = performanceMetrics(graphOf(metric('output', [0, 100, 0]), metric('heart_rate', [0, 120, 130])));
    expect(output?.points).toEqual([[0, 0], [5, 100], [10, 0]]);
    expect(hr?.points).toEqual([[5, 120], [10, 130]]);
  });

  test('values beyond the time axis, a missing axis, no metrics or no graph give fewer or none, never an error', () => {
    expect(performanceMetrics(graphOf(metric('cadence', [80, 85, 90, 95, 99])))[0]?.points).toEqual([[0, 80], [5, 85], [10, 90]]);
    expect(performanceMetrics({ metrics: [metric('output', [1, 2, 3])] })).toEqual([]);
    expect(performanceMetrics({ seconds_since_pedaling_start: [0, 5] })).toEqual([]);
    expect(performanceMetrics(undefined)).toEqual([]);
  });
});

describe('imported copies', () => {
  const imported = (ctx: SourceContext) =>
    ctx.db.query('SELECT vendor_id, imported FROM workout_summaries ORDER BY vendor_id').all();

  test("the originated flag is stored as imported: false is 1, true is 0, absent is NULL", async () => {
    const { ctx, fake } = await connected();
    // Peloton says nothing about the newest one.
    delete fake.state.workouts[0]?.is_peloton_originated_workout;
    await pelotonAdapter.sync(ctx);
    expect(imported(ctx)).toEqual([
      { vendor_id: 'wo-0000', imported: null },
      { vendor_id: 'wo-0001', imported: 0 },
      { vendor_id: 'wo-0002', imported: 0 },
      { vendor_id: 'wo-0003', imported: 0 },
      { vendor_id: 'wo-0004', imported: 0 },
      { vendor_id: 'wo-0005', imported: 1 },
    ]);
  });

  test('a database stored before the flag picks it up on the next sync, every row kept', async () => {
    const { ctx } = await connected();
    await pelotonAdapter.sync(ctx);
    ctx.db.run('UPDATE workout_summaries SET imported = NULL');
    await pelotonAdapter.sync(ctx);
    expect(imported(ctx)).toHaveLength(6);
    expect(ctx.db.query('SELECT vendor_id FROM workout_summaries WHERE imported = 1').all()).toEqual([{ vendor_id: 'wo-0005' }]);
  });
});

describe('class muscles', () => {
  const shares = (ctx: SourceContext, id: string) =>
    (ctx.db.query('SELECT muscle_shares AS s FROM workout_summaries WHERE vendor_id = ?').get(id) as { s: string | null }).s;
  /** FAKE_STRENGTH_SCORE as stored: Peloton's own muscle names with their percentages, unmapped. */
  const STRENGTH_SCORES = Object.fromEntries(FAKE_STRENGTH_SCORE.map((s) => [s.muscle_group, s.percentage]));
  const expectStrengthShares = (json: string | null) => expect(JSON.parse(json ?? 'null')).toEqual(STRENGTH_SCORES);

  test("each class's details are fetched once, however many workouts took it, and never again", async () => {
    const { ctx, fake } = await connected({ workouts: 12 });
    await pelotonAdapter.sync(ctx);
    // Twelve workouts of six classes.
    expect(fake.libraryCalls().map((c) => c.path).sort()).toEqual(
      ['bike_bootcamp', 'caesar', 'cycling', 'running', 'strength', 'yoga'].map((d) => `/api/ride/ride-${d}/details`),
    );
    expect(rawCount(ctx, 'ride_details')).toBe(6);
    const first = everything(ctx);

    fake.state.calls.length = 0;
    await pelotonAdapter.sync(ctx);
    expect(fake.libraryCalls()).toEqual([]);
    expect(everything(ctx)).toEqual(first);
  });

  test("a class's muscle scores are stored on its workouts as Peloton named them; the stored workout details lack them", async () => {
    const { ctx } = await connected({ workouts: 12 });
    await pelotonAdapter.sync(ctx);
    expect(raw(ctx, 'workout_detail', 'wo-0001').ride.muscle_group_score).toBeUndefined();
    expectStrengthShares(shares(ctx, 'wo-0001'));
    expectStrengthShares(shares(ctx, 'wo-0007'));
    // A name the app does not know is kept as Peloton named it, so Settings can list it.
    expect(JSON.parse(shares(ctx, 'wo-0001') ?? '{}')).toMatchObject({ serratus: 1, core: 35 });
    // A class whose details carry no scores.
    expect(shares(ctx, 'wo-0000')).toBeNull();
  });

  test("scores on the workout's own class are used when the class's details are not served", async () => {
    const { ctx } = await connected({ rideDetailsNotServed: true, joinedRideScore: true });
    expect(await pelotonAdapter.sync(ctx)).toEqual({ message: null });
    expect(rawCount(ctx, 'ride_details')).toBe(0);
    expectStrengthShares(shares(ctx, 'wo-0001'));
  });

  test('with no scores anywhere a class has none, and the run still succeeds', async () => {
    const { ctx } = await connected({ rideDetailsNotServed: true });
    expect(await pelotonAdapter.sync(ctx)).toEqual({ message: null });
    expect(shares(ctx, 'wo-0001')).toBeNull();
  });
});

describe('secrets', () => {
  test('no password or token is in any table but connections, a sync log, a response or console output', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(...args)),
    );
    try {
      const fake = fakePeloton();
      const db = openDb(tempDir());
      const ctx: SourceContext = { db, env: {}, fetch: fake.fetch, now: () => NOW, sleep: async () => {} };
      const app = createApp(ctx);
      const post = (password: string) =>
        app.request('/api/sources/peloton/connect', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: FAKE_PELOTON_USERNAME, password }),
        });
      const bodies: string[] = [];

      const ok = await post(FAKE_PELOTON_PASSWORD);
      expect(ok.status).toBe(200);
      bodies.push(await ok.text());
      fake.expireAccess();
      await syncSource(ctx, 'peloton');
      expect(lastRun(ctx).ok).toBe(1);
      const secrets = [FAKE_PELOTON_PASSWORD, fake.state.accessToken, fake.state.refreshToken];

      const wrong = await post(`${FAKE_PELOTON_PASSWORD}-typo`);
      expect(wrong.status).toBe(400);
      bodies.push(await wrong.text());
      fake.state.errorsEverything = true;
      await syncSource(ctx, 'peloton');
      expect(lastRun(ctx).ok).toBe(0);
      bodies.push(await (await app.request('/api/sources')).text());

      const tables = db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name != 'connections'")
        .all()
        .map((t) => t.name);
      expect(tables).toContain('sync_runs');
      const dump = JSON.stringify(tables.map((t) => db.query(`SELECT * FROM ${t}`).all()));
      expect(JSON.stringify(db.query('SELECT * FROM connections').all())).not.toContain(FAKE_PELOTON_PASSWORD);
      for (const text of [dump, ...bodies, JSON.stringify(logged)]) {
        for (const secret of secrets) expect(text).not.toContain(secret);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
