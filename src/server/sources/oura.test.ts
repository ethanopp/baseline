import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countedWorkouts } from '../analytics/workout-records';
import { openDb, readCursor, writeCursor } from '../db';
import { syncSource } from '../sync';
import { type SourceContext, sourceStatuses } from './index';
import { SCOPES, ouraAdapter } from './oura';
import { FAKE_OURA_ENV, type FakeOuraOptions, fakeOura } from './oura.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-oura-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function setup(opts: FakeOuraOptions = {}) {
  const fake = fakeOura(opts);
  const ctx: SourceContext = { db: openDb(tempDir()), env: FAKE_OURA_ENV, fetch: fake.fetch, now: () => NOW, sleep: async () => {} };
  return { ctx, fake };
}

async function connected(opts: FakeOuraOptions = {}) {
  const s = setup(opts);
  await ouraAdapter.connect.completeConnect(s.ctx, new URLSearchParams({ code: 'good-code', state: 'x' }));
  return s;
}

const count = (ctx: SourceContext, sql: string) => (ctx.db.query(sql).get() as { n: number }).n;
const lastRun = (ctx: SourceContext) =>
  ctx.db.query('SELECT ok, message FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { ok: number; message: string | null };
const ouraStatus = (ctx: SourceContext) => sourceStatuses(ctx.db, ctx.env).find((s) => s.id === 'oura');
/** Every stored row, so two databases can be compared whole. */
const everything = (ctx: SourceContext) => ({
  raw: ctx.db.query("SELECT kind, vendor_id, payload FROM raw_records WHERE source = 'oura' ORDER BY kind, vendor_id").all(),
  scores: ctx.db.query('SELECT * FROM daily_scores ORDER BY day').all(),
  workouts: ctx.db.query('SELECT * FROM workout_summaries ORDER BY vendor_id').all(),
});

describe('connecting', () => {
  test('the approval page asks for every scope and returns to OURA_REDIRECT_URI', () => {
    const url = new URL(ouraAdapter.connect.authorizeUrl(setup().ctx, 'st4te'));
    expect(url.origin + url.pathname).toBe('https://cloud.ouraring.com/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe(
      'email personal daily heartrate workout tag session spo2 heart_health stress ring_configuration',
    );
    expect(SCOPES.split(' ')).toHaveLength(11);
    // daily_resilience needs `stress`; ring_configuration and ring_battery_level need `ring_configuration`.
    expect(SCOPES.split(' ')).toEqual(expect.arrayContaining(['stress', 'ring_configuration']));
    expect(url.searchParams.get('redirect_uri')).toBe(FAKE_OURA_ENV.OURA_REDIRECT_URI);
    expect(url.searchParams.get('client_id')).toBe('fake-oura-client-id');
    expect(url.searchParams.get('state')).toBe('st4te');
    expect(url.searchParams.get('response_type')).toBe('code');
  });

  test('an approved code stores the tokens and expiry', async () => {
    const { ctx } = await connected();
    expect(ctx.db.query('SELECT * FROM connections').get()).toEqual({
      source: 'oura',
      connected_at: NOW.toISOString(),
      access_token: 'oura-access-1',
      refresh_token: 'oura-refresh-1',
      expires_at: '2026-06-16T12:00:00.000Z',
      vendor_user_id: null,
      scope: null,
    });
  });

  test('a refused approval or a rejected code throws and stores nothing', async () => {
    const { ctx } = setup({ denyCode: 'bad' });
    await expect(ouraAdapter.connect.completeConnect(ctx, new URLSearchParams({ error: 'access_denied' }))).rejects.toThrow(
      'Oura: access was not granted (access_denied)',
    );
    await expect(ouraAdapter.connect.completeConnect(ctx, new URLSearchParams({ code: 'bad' }))).rejects.toThrow(
      'Oura: invalid_grant (HTTP 400)',
    );
    expect(count(ctx, 'SELECT count(*) AS n FROM connections')).toBe(0);
  });
});

describe('tokens', () => {
  test('an expiring token is refreshed, and the rotated refresh token saved, before any data call', async () => {
    const { ctx, fake } = await connected();
    ctx.db.run("UPDATE connections SET expires_at = '2026-06-15T12:04:00.000Z'");
    let savedAtFirstDataCall: unknown;
    const inner = ctx.fetch;
    ctx.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (savedAtFirstDataCall === undefined && String(input).includes('/v2/usercollection/')) {
        savedAtFirstDataCall = ctx.db.query('SELECT access_token, refresh_token FROM connections').get();
      }
      return inner(input, init);
    }) as typeof fetch;

    await ouraAdapter.sync(ctx);

    expect(fake.state.calls.slice(0, 3).map((c) => c.params.grant_type ?? c.endpoint)).toEqual([
      'authorization_code',
      'refresh_token',
      'personal_info',
    ]);
    expect(savedAtFirstDataCall).toEqual({ access_token: 'oura-access-2', refresh_token: 'oura-refresh-2' });
    expect(fake.state.usedRefreshTokens).toEqual(['oura-refresh-1']);
  });

  test('a token Oura stops accepting mid-run is refreshed once and the call retried', async () => {
    const { ctx, fake } = await connected();
    fake.expireAccessToken();
    expect(await ouraAdapter.sync(ctx)).toEqual({ message: null });
    expect(fake.state.calls.slice(0, 4).map((c) => c.params.grant_type ?? c.endpoint)).toEqual([
      'authorization_code',
      'personal_info',
      'refresh_token',
      'personal_info',
    ]);
    expect(ctx.db.query('SELECT refresh_token FROM connections').get()).toEqual({ refresh_token: 'oura-refresh-2' });
  });

  test('a rejected token fails the run with a reconnect message and keeps the connection', async () => {
    const { ctx, fake } = await connected();
    fake.state.rejectTokens = true;
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: 'Oura rejected the saved token; connect again (invalid_grant)' });
    expect(ouraStatus(ctx)).toMatchObject({ connected: true, lastError: expect.stringContaining('connect again') });
  });

  test('no token or code appears in any message or console output', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(...args)),
    );
    try {
      const messages: string[] = [];
      const { ctx, fake } = await connected();
      for (const status of [500, 403]) {
        fake.state.failWith = status;
        await syncSource(ctx, 'oura');
        messages.push(String(lastRun(ctx).message));
      }
      fake.state.failWith = undefined;
      fake.state.rejectTokens = true;
      await syncSource(ctx, 'oura');
      messages.push(String(lastRun(ctx).message));
      const denied = setup({ denyCode: 'secret-code' });
      await ouraAdapter
        .connect.completeConnect(denied.ctx, new URLSearchParams({ code: 'secret-code' }))
        .catch((err: Error) => messages.push(err.message));

      expect(messages).toEqual([
        'Oura: HTTP 500 (personal_info)',
        'Oura refused every data type; the membership may have ended, or connect again',
        'Oura rejected the saved token; connect again (invalid_grant)',
        'Oura: invalid_grant (HTTP 400)',
      ]);
      const seen = JSON.stringify([messages, logged.map(String)]);
      expect(seen).not.toMatch(/oura-access-|oura-refresh-|secret-code|fake-oura-client-secret/);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('sync', () => {
  test('every kind of data Oura offers lands in raw_records, over the full history', async () => {
    const { ctx, fake } = await connected();
    expect(await ouraAdapter.sync(ctx)).toEqual({ message: null });
    const kinds = ctx.db
      .query<{ kind: string }, []>("SELECT DISTINCT kind FROM raw_records WHERE source = 'oura' ORDER BY kind")
      .all()
      .map((r) => r.kind);
    expect(kinds).toEqual(
      [
        'battery_day',
        'daily_activity',
        'daily_cardiovascular_age',
        'daily_readiness',
        'daily_resilience',
        'daily_sleep',
        'daily_spo2',
        'daily_stress',
        'enhanced_tag',
        'heartrate_day',
        'personal_info',
        'rest_mode_period',
        'ring_configuration',
        'session',
        'sleep',
        'sleep_time',
        'tag',
        'vO2_max',
        'workout',
      ].toSorted(),
    );
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind = 'daily_sleep'")).toBe(40);
    expect(fake.callsOf('daily_sleep')[0]?.params).toMatchObject({ start_date: '2015-01-01', end_date: '2026-06-16' });
    // Samples stored one row per UTC date, as received.
    expect(
      ctx.db.query("SELECT vendor_id FROM raw_records WHERE kind = 'heartrate_day' ORDER BY vendor_id").all(),
    ).toEqual([{ vendor_id: '2026-04-25' }, { vendor_id: '2026-05-30' }, { vendor_id: '2026-05-31' }, { vendor_id: '2026-06-01' }]);
    // Every data call carried a Bearer token and a User-Agent (the fake throws otherwise).
    expect(fake.state.dataCalls).toBeGreaterThan(19);
  });

  test('a second sync adds no rows and asks only from a week before the last pass', async () => {
    const { ctx, fake } = await connected();
    await ouraAdapter.sync(ctx);
    const before = everything(ctx);
    await ouraAdapter.sync(ctx);
    expect(everything(ctx)).toEqual(before);
    expect(fake.callsOf('daily_sleep').at(-1)?.params).toMatchObject({ start_date: '2026-06-08' });
    expect(fake.callsOf('heartrate').at(-1)?.params.start_datetime).toBe('2026-06-13T00:00:00+00:00');
  });

  test('a rate limit fails the run with a resume message; the next run ends where an uninterrupted one does', async () => {
    const reference = await connected({ pageSize: 5 });
    await ouraAdapter.sync(reference.ctx);

    const { ctx, fake } = await connected({ pageSize: 5, rateLimitAfter: 6 });
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: 'Oura rate limit reached; the sync resumes where it stopped next time' });
    expect(ouraStatus(ctx)?.lastError).toContain('rate limit');
    // What it got before the limit is kept, and normalized.
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind = 'workout'")).toBe(3);
    expect(count(ctx, 'SELECT count(*) AS n FROM workout_summaries')).toBe(3);
    const pagesBefore = fake.callsOf('daily_activity').length;

    fake.state.rateLimitAfter = undefined;
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    // daily_activity got three pages, then its fourth was refused; the next run asks for that page.
    expect(pagesBefore).toBe(4);
    expect(fake.callsOf('daily_activity')[pagesBefore]?.params.next_token).toBe('page-15');
    expect(everything(ctx)).toEqual(everything(reference.ctx));
  });

  test('VO2 max lands on its day when Oura sends a value', async () => {
    const { ctx, fake } = await connected();
    fake.state.collections.vO2_max = [
      { id: 'v-1', day: '2026-05-20', timestamp: '2026-05-20T00:00:00+00:00', vo2_max: 44.5 },
      { id: 'v-2', day: '2026-05-31', timestamp: '2026-05-31T00:00:00+00:00', vo2_max: null },
    ];
    await ouraAdapter.sync(ctx);
    expect(ctx.db.query("SELECT day, vo2_max FROM daily_scores WHERE vo2_max IS NOT NULL").all()).toEqual([
      { day: '2026-05-20', vo2_max: 44.5 },
    ]);
  });

  test('a saved next_token Oura no longer accepts restarts that pass instead of failing', async () => {
    const { ctx } = await connected();
    ctx.db
      .query("INSERT INTO sync_cursors (source, stream, cursor) VALUES ('oura', 'daily_sleep', ?)")
      .run(JSON.stringify({ since: null, nextToken: 'expired', pendingSince: '2026-06-15' }));
    expect(await ouraAdapter.sync(ctx)).toEqual({ message: null });
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind = 'daily_sleep'")).toBe(40);
  });

  test('scores, steps and workout summaries are readable after a sync, heart rate filled from samples', async () => {
    const { ctx } = await connected();
    await ouraAdapter.sync(ctx);
    expect(ctx.db.query("SELECT * FROM daily_scores WHERE day = '2026-06-01'").get()).toEqual({
      source: 'oura',
      day: '2026-06-01',
      sleep_score: 80,
      readiness_score: 70,
      activity_score: 60,
      steps: 8000,
      strength_score: null,
      strength_upper: null,
      strength_lower: null,
      strength_core: null,
      // From the day's longest long sleep, not its shorter one (48 bpm, 60 ms) or its nap (45 bpm, 70 ms).
      resting_hr: 52,
      hrv: 40,
      // Oura sent VO2 max documents without a value.
      vo2_max: null,
    });
    expect(count(ctx, 'SELECT count(*) AS n FROM daily_scores')).toBe(40);

    const workouts = ctx.db.query('SELECT * FROM workout_summaries ORDER BY started_at').all();
    expect(workouts).toEqual([
      {
        source: 'oura',
        vendor_id: 'w-yoga',
        started_at: '2026-05-20T10:00:00.000Z',
        ended_at: '2026-05-20T10:30:00.000Z',
        kind: 'yoga',
        workout_type: 'other',
        name: 'yoga',
        duration_s: 1800,
        calories: 90,
        distance_m: null,
        // No samples at all: heart rate stays empty.
        avg_hr: null,
        max_hr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exercise_count: null,
        volume_kg: null,
        hr_series: null,
        // Oura's own intensity, kept for the muscle map's duration estimate.
        intensity: 'easy',
        muscle_shares: null,
        imported: null,
        planned_s: null,
      },
      {
        source: 'oura',
        vendor_id: 'w-run',
        started_at: '2026-05-30T11:00:00.000Z',
        ended_at: '2026-05-30T11:45:00.000Z',
        kind: 'running',
        workout_type: 'cardio',
        name: 'running',
        duration_s: 2700,
        calories: 420,
        distance_m: 7400,
        // 120..160 every 5 minutes; the 190 at 11:50 is outside the window.
        avg_hr: (120 + 124 + 129 + 133 + 138 + 142 + 147 + 151 + 156 + 160) / 10,
        max_hr: 160,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exercise_count: null,
        volume_kg: null,
        // Every in-window sample, seconds from the start: the series the averages come from.
        hr_series: JSON.stringify([0, 5, 10, 15, 20, 25, 30, 35, 40, 45].map((m) => [m * 60, 120 + Math.round((m / 45) * 40)])),
        intensity: 'hard',
        muscle_shares: null,
        imported: null,
        planned_s: null,
      },
      {
        source: 'oura',
        vendor_id: 'w-lift',
        started_at: '2026-05-31T23:40:00.000Z',
        ended_at: '2026-06-01T00:30:00.000Z',
        kind: 'strength_training',
        workout_type: 'strength',
        name: 'Upper body',
        duration_s: 3000,
        calories: 250,
        distance_m: null,
        // Samples from both UTC dates the workout spans.
        avg_hr: 340 / 3,
        max_hr: 130,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exercise_count: null,
        volume_kg: null,
        hr_series: JSON.stringify([[300, 100], [900, 110], [2400, 130]]),
        intensity: 'moderate',
        muscle_shares: null,
        imported: null,
        planned_s: null,
      },
    ]);
  });

  test('data types Oura refuses (unticked at consent) are named; every other stream, heart rate included, still syncs', async () => {
    const { ctx, fake } = await connected({ refuse: { session: 403, tag: 401 } });
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: 'not shared: session, tag' });
    // Streams after the refused ones were fetched, and workouts still get heart rate from samples.
    expect(fake.callsOf('heartrate').length).toBeGreaterThan(0);
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind IN ('enhanced_tag', 'battery_day')")).toBeGreaterThan(1);
    expect(count(ctx, 'SELECT count(avg_hr) AS n FROM workout_summaries')).toBe(2);
    // One refresh for the first 401; a refusal is not mistaken for an expired token after that.
    expect(fake.state.usedRefreshTokens).toEqual(['oura-refresh-1']);
  });

  test('types needing the stress and ring_configuration scopes are named when refused, and arrive with full history once approved', async () => {
    const opts: FakeOuraOptions = { refuse: { ring_configuration: 401, daily_resilience: 401, ring_battery_level: 401 } };
    const { ctx, fake } = await connected(opts);
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: 'not shared: ring_configuration, daily_resilience, ring_battery_level' });
    const scoped = "SELECT count(*) AS n FROM raw_records WHERE kind IN ('ring_configuration', 'daily_resilience', 'battery_day')";
    expect(count(ctx, scoped)).toBe(0);
    const firstHeartrate = fake.callsOf('heartrate')[0]?.params.start_datetime;

    // The owner reconnects and approves the new scopes.
    delete opts.refuse;
    const resilienceBefore = fake.callsOf('daily_resilience').length;
    const batteryBefore = fake.callsOf('ring_battery_level').length;
    await syncSource(ctx, 'oura');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    for (const kind of ['ring_configuration', 'daily_resilience', 'battery_day']) {
      expect(count(ctx, `SELECT count(*) AS n FROM raw_records WHERE kind = '${kind}'`)).toBeGreaterThan(0);
    }
    // Full history: nothing was saved for them while refused, so they start from the beginning.
    expect(fake.callsOf('daily_resilience')[resilienceBefore]?.params.start_date).toBe('2015-01-01');
    expect(fake.callsOf('ring_battery_level')[batteryBefore]?.params.start_datetime).toBe(firstHeartrate);
  });
});

describe('deletions at the source', () => {
  const hoursAfter = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
  const gone = (ctx: SourceContext) =>
    ctx.db.query("SELECT kind, vendor_id FROM gone_at_source WHERE source = 'oura' ORDER BY vendor_id").all();
  /** Takes a document out of the fake's collection; the function returned puts it back. */
  const remove = (fake: ReturnType<typeof fakeOura>, endpoint: string, id: string) => {
    const docs = fake.state.collections[endpoint] ?? [];
    const [doc] = docs.splice(
      docs.findIndex((d) => d.id === id),
      1,
    );
    return () => void (doc && docs.push(doc));
  };
  const counted = (ctx: SourceContext) => {
    const c = countedWorkouts(ctx.db, ['oura']);
    return ctx.db
      .query<{ vendor_id: string }, string[]>(`SELECT vendor_id FROM ${c.sql} ORDER BY vendor_id`)
      .all(...c.params)
      .map((r) => r.vendor_id);
  };
  const dayRow = (ctx: SourceContext, day: string) =>
    ctx.db
      .query('SELECT sleep_score, readiness_score, activity_score, resting_hr, hrv FROM daily_scores WHERE source = ? AND day = ?')
      .get('oura', day);
  const syncAt = async (ctx: SourceContext, h: number) => {
    ctx.now = () => hoursAfter(h);
    await syncSource(ctx, 'oura');
  };
  /** Connected and fully imported at NOW, as a first sync leaves it. */
  async function imported(opts: FakeOuraOptions = {}) {
    const s = await connected(opts);
    await ouraAdapter.sync(s.ctx);
    return s;
  }

  test('a due sync hides a removed workout and daily documents, keeping their records; returned, they come back', async () => {
    const { ctx, fake } = await imported();
    expect(counted(ctx)).toEqual(['w-lift', 'w-run', 'w-yoga']);
    const putBack = [
      remove(fake, 'workout', 'w-yoga'),
      remove(fake, 'daily_sleep', 'daily_sleep-2026-05-25'),
      // The newest night's main sleep: its shorter long sleep (48 bpm, 60 ms) becomes the night's.
      remove(fake, 'sleep', 'sleep-2026-06-01'),
    ];

    await syncAt(ctx, 20);
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    expect(gone(ctx)).toEqual([
      { kind: 'record', vendor_id: 'daily_sleep-2026-05-25' },
      { kind: 'record', vendor_id: 'sleep-2026-06-01' },
      { kind: 'workout', vendor_id: 'w-yoga' },
    ]);
    // Only the reconciled streams asked from the start; the others asked from a week before.
    expect(fake.callsOf('workout').at(-1)?.params.start_date).toBe('2015-01-01');
    expect(fake.callsOf('daily_stress').at(-1)?.params.start_date).toBe('2026-06-08');
    expect(counted(ctx)).toEqual(['w-lift', 'w-run']);
    // Hidden, not erased.
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE vendor_id IN ('w-yoga', 'daily_sleep-2026-05-25', 'sleep-2026-06-01')")).toBe(3);
    expect(count(ctx, "SELECT count(*) AS n FROM workout_summaries WHERE vendor_id = 'w-yoga'")).toBe(1);
    // The day loses only the gone document's figure.
    expect(dayRow(ctx, '2026-05-25')).toMatchObject({ sleep_score: null, readiness_score: 77, activity_score: 67 });
    expect(dayRow(ctx, '2026-06-01')).toMatchObject({ sleep_score: 80, resting_hr: 48, hrv: 60 });

    for (const put of putBack) put();
    await syncAt(ctx, 40);
    expect(gone(ctx)).toEqual([]);
    expect(counted(ctx)).toEqual(['w-lift', 'w-run', 'w-yoga']);
    expect(dayRow(ctx, '2026-05-25')).toMatchObject({ sleep_score: 73, readiness_score: 77, activity_score: 67 });
    expect(dayRow(ctx, '2026-06-01')).toMatchObject({ resting_hr: 52, hrv: 40 });
  });

  test('a day whose documents are all gone has no row', async () => {
    const { ctx, fake } = await imported();
    fake.state.collections.vO2_max = [{ id: 'v-1', day: '2026-05-01', vo2_max: 44.5 }];
    await syncAt(ctx, 20);
    expect(dayRow(ctx, '2026-05-01')).toMatchObject({ sleep_score: 79 });
    for (const endpoint of ['daily_sleep', 'daily_readiness', 'daily_activity', 'sleep']) {
      remove(fake, endpoint, `${endpoint}-2026-05-01`);
    }
    fake.state.collections.vO2_max = [{ id: 'v-2', day: '2026-05-31', vo2_max: 45 }];
    await syncAt(ctx, 40);
    expect(dayRow(ctx, '2026-05-01')).toBeNull();
    expect(count(ctx, "SELECT count(*) AS n FROM daily_scores WHERE source = 'oura'")).toBe(39);
  });

  test('within 20 hours of the last complete read a sync asks from a week before and marks nothing', async () => {
    const { ctx, fake } = await imported();
    remove(fake, 'workout', 'w-yoga');
    await syncAt(ctx, 19);
    expect(fake.callsOf('workout').at(-1)?.params.start_date).toBe('2026-06-08');
    expect(gone(ctx)).toEqual([]);
    expect(counted(ctx)).toEqual(['w-lift', 'w-run', 'w-yoga']);
  });

  test.each([500, 429])(
    'a read whose second page answers %i marks nothing; the resumed pass marks nothing; the run after reads whole and marks',
    async (status) => {
      const { ctx, fake } = await imported();
      remove(fake, 'daily_sleep', 'daily_sleep-2026-05-25');
      fake.state.failPage = { endpoint: 'daily_sleep', token: 'page-10', status };
      await syncAt(ctx, 20);
      expect(lastRun(ctx).ok).toBe(0);
      expect(gone(ctx)).toEqual([]);
      expect(readCursor(ctx.db, 'oura', 'daily_sleep')).toMatchObject({ nextToken: 'page-10', reconciledAt: NOW.toISOString() });

      fake.state.failPage = undefined;
      await syncAt(ctx, 21);
      expect(fake.callsOf('daily_sleep').at(-1)?.params).toMatchObject({ start_date: '2015-01-01' });
      expect(gone(ctx)).toEqual([]);
      expect(readCursor(ctx.db, 'oura', 'daily_sleep')).toMatchObject({ reconciledAt: NOW.toISOString() });

      await syncAt(ctx, 22);
      expect(gone(ctx)).toEqual([{ kind: 'record', vendor_id: 'daily_sleep-2026-05-25' }]);
      expect(dayRow(ctx, '2026-05-25')).toMatchObject({ sleep_score: null });
    },
  );

  test('a pass restarted after a rejected saved next_token reads to the end but marks nothing', async () => {
    const { ctx, fake } = await imported();
    remove(fake, 'daily_sleep', 'daily_sleep-2026-05-25');
    writeCursor(ctx.db, 'oura', 'daily_sleep', {
      since: '2026-06-15',
      nextToken: 'expired',
      pendingStart: '2015-01-01',
      pendingSince: '2026-06-16',
      reconciledAt: NOW.toISOString(),
    });
    await syncAt(ctx, 20);
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    expect(fake.callsOf('daily_sleep').at(-1)?.params).toMatchObject({ start_date: '2015-01-01' });
    expect(gone(ctx)).toEqual([]);
    expect(readCursor(ctx.db, 'oura', 'daily_sleep')).toEqual({ since: '2026-06-16', reconciledAt: NOW.toISOString() });
  });

  test('a whole read that lists nothing marks nothing', async () => {
    const { ctx, fake } = await imported();
    fake.state.collections.vO2_max = [];
    await syncAt(ctx, 20);
    expect(gone(ctx)).toEqual([]);
  });
});
