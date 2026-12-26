import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { resolvedWeights } from '../analytics/measures';
import { syncSource } from '../sync';
import { type SourceContext, sourceStatuses } from './index';
import { REQUEST_BUDGET_PER_RUN, SCOPES, withingsAdapter } from './withings';
import { FAKE_BASE_S, FAKE_WITHINGS_ENV, type FakeWithingsOptions, fakeWithings } from './withings.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-withings-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A clock both the app and the fake read, so a test can move time forward. */
function setup(opts: FakeWithingsOptions = {}) {
  const clock = { t: new Date('2026-06-15T12:00:00Z') };
  const now = () => clock.t;
  const fake = fakeWithings({ now, ...opts });
  const ctx: SourceContext = { db: openDb(tempDir()), env: FAKE_WITHINGS_ENV, fetch: fake.fetch, now, sleep: async () => {} };
  return { ctx, fake, clock };
}

async function connected(opts: FakeWithingsOptions = {}) {
  const s = setup(opts);
  await withingsAdapter.connect.completeConnect(s.ctx, new URLSearchParams({ code: 'good-code', state: 'x' }));
  return s;
}

const count = (ctx: SourceContext, sql: string) => (ctx.db.query(sql).get() as { n: number }).n;
const lastRun = (ctx: SourceContext) =>
  ctx.db.query('SELECT ok, message FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { ok: number; message: string | null };

describe('connecting', () => {
  test('the approval page asks for every scope and returns to WITHINGS_REDIRECT_URI', () => {
    const url = new URL(withingsAdapter.connect.authorizeUrl(setup().ctx, 'st4te'));
    expect(url.searchParams.get('scope')).toBe('user.info,user.metrics,user.activity,user.sleepevents');
    expect(SCOPES.split(',')).toHaveLength(4);
    expect(url.searchParams.get('redirect_uri')).toBe(FAKE_WITHINGS_ENV.WITHINGS_REDIRECT_URI);
    expect(url.searchParams.get('client_id')).toBe('fake-client-id');
    expect(url.searchParams.get('state')).toBe('st4te');
    expect(url.searchParams.get('response_type')).toBe('code');
  });

  test('an approved code stores the tokens, expiry, user and scope', async () => {
    const { ctx } = await connected();
    expect(ctx.db.query('SELECT * FROM connections').get()).toEqual({
      source: 'withings',
      connected_at: '2026-06-15T12:00:00.000Z',
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: '2026-06-15T15:00:00.000Z',
      vendor_user_id: '31337',
      scope: SCOPES,
    });
  });

  test('a refused approval or a rejected code throws and stores nothing', async () => {
    const { ctx } = setup({ denyCode: 'bad' });
    await expect(
      withingsAdapter.connect.completeConnect(ctx, new URLSearchParams({ error: 'access_denied' })),
    ).rejects.toThrow('Withings: access was not granted (access_denied)');
    await expect(withingsAdapter.connect.completeConnect(ctx, new URLSearchParams({ code: 'bad' }))).rejects.toThrow(
      'Withings: invalid code (status 503)',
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
      if (savedAtFirstDataCall === undefined && !String(input).endsWith('/v2/oauth2')) {
        savedAtFirstDataCall = ctx.db.query('SELECT access_token, refresh_token FROM connections').get();
      }
      return inner(input, init);
    }) as typeof fetch;

    await withingsAdapter.sync(ctx);

    const order = fake.state.calls.map((c) => c.params.grant_type ?? c.action);
    expect(order.slice(0, 3)).toEqual(['authorization_code', 'refresh_token', 'getmeas']);
    expect(savedAtFirstDataCall).toEqual({ access_token: 'access-2', refresh_token: 'refresh-2' });
    expect(fake.state.usedRefreshTokens).toEqual(['refresh-1']);
  });

  test('a token Withings stops accepting mid-run is refreshed once and the call retried', async () => {
    const { ctx, fake } = await connected();
    fake.expireAccessToken();
    expect(await withingsAdapter.sync(ctx)).toEqual({ message: null });
    const order = fake.state.calls.map((c) => c.params.grant_type ?? c.action);
    expect(order.slice(0, 4)).toEqual(['authorization_code', 'getmeas', 'refresh_token', 'getmeas']);
    expect(ctx.db.query('SELECT refresh_token FROM connections').get()).toEqual({ refresh_token: 'refresh-2' });
  });

  test('a rejected token fails the run with a reconnect message and keeps the connection', async () => {
    const { ctx, fake } = await connected();
    fake.state.rejectTokens = true;
    await syncSource(ctx, 'withings');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: 'Withings rejected the saved token; connect again (status 503)' });
    const status = sourceStatuses(ctx.db, ctx.env)[0];
    expect(status).toMatchObject({ connected: true, lastError: expect.stringContaining('connect again') });
    // No token appears in what is stored for the screen.
    expect(lastRun(ctx).message).not.toMatch(/access-|refresh-/);
  });
});

describe('sync', () => {
  test('pages through the full history and shows the 30 newest weights in kg as received', async () => {
    const { ctx, fake } = await connected();
    expect(await withingsAdapter.sync(ctx)).toEqual({ message: null });

    expect(fake.callsOf('getmeas').map((c) => [c.params.lastupdate, c.params.offset])).toEqual([
      ['0', undefined],
      ['0', '10'],
      ['0', '20'],
      ['0', '30'],
    ]);
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind = 'measure_group'")).toBe(37);
    const weights = resolvedWeights(ctx.db, 30);
    expect(weights).toHaveLength(30);
    expect(weights[0]).toEqual({ source: 'withings', measuredAt: new Date(FAKE_BASE_S * 1000).toISOString(), kg: 80 });
    expect(weights[29]?.kg).toBeCloseTo(77.1, 6);
    expect(weights.map((w) => w.measuredAt)).toEqual(weights.map((w) => w.measuredAt).toSorted().reverse());
  });

  test('every body measure the scale reports is kept; objectives (category 2) are not readings', async () => {
    const { ctx } = await connected();
    await withingsAdapter.sync(ctx);
    const newest = ctx.db
      .query('SELECT type, value, unit FROM body_measures WHERE measured_at = ? ORDER BY type')
      .all(new Date(FAKE_BASE_S * 1000).toISOString());
    expect(newest).toEqual([
      { type: 1, value: 80000, unit: -3 },
      { type: 6, value: 215, unit: -1 },
      { type: 8, value: 17200, unit: -3 },
      { type: 76, value: 59800, unit: -3 },
      { type: 88, value: 3100, unit: -3 },
    ]);
    expect(resolvedWeights(ctx.db, 30).some((w) => w.kg === 70)).toBe(false);
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE payload LIKE '%\"category\":2%'")).toBe(1);
  });

  test('every kind of data Withings offers lands in raw_records', async () => {
    const { ctx } = await connected();
    await withingsAdapter.sync(ctx);
    const kinds = ctx.db
      .query<{ kind: string }, []>("SELECT DISTINCT kind FROM raw_records WHERE source = 'withings' ORDER BY kind")
      .all()
      .map((r) => r.kind);
    expect(kinds).toEqual([
      'activity_day',
      'device',
      'heart_record',
      'heart_signal',
      'intraday_activity',
      'measure_group',
      'sleep_series',
      'sleep_summary',
      'workout',
    ]);
    // The full history and every field, not only what Withings returns by default.
    const stored = (kind: string, path: string) =>
      ctx.db
        .query<{ v: unknown }, [string]>(`SELECT json_extract(payload, '${path}') AS v FROM raw_records WHERE kind = ? ORDER BY vendor_id LIMIT 1`)
        .get(kind)?.v;
    const oldHeart = String(Date.UTC(2019, 0, 15) / 1000);
    expect(count(ctx, `SELECT count(*) AS n FROM raw_records WHERE kind = 'heart_record' AND vendor_id = '${oldHeart}'`)).toBe(1);
    expect(stored('activity_day', '$.hr_average')).toBe(70);
    expect(stored('workout', '$.data.hr_average')).toBe(128);
    expect(stored('sleep_summary', '$.data')).toBe('{"total_sleep_time":25000,"sleep_score":80}');
    expect(stored('intraday_activity', '$.series')).toContain('heart_rate');
    expect(stored('sleep_series', '$.series')).toContain('"rr"');
  });

  test('a second sync adds no rows, and a group edited in Withings replaces its measures', async () => {
    const { ctx, fake, clock } = await connected();
    await withingsAdapter.sync(ctx);
    const rows = () => [
      count(ctx, 'SELECT count(*) AS n FROM raw_records'),
      count(ctx, 'SELECT count(*) AS n FROM body_measures'),
    ];
    const before = rows();

    clock.t = new Date(clock.t.getTime() + 3_600_000);
    await withingsAdapter.sync(ctx);
    expect(rows()).toEqual(before);
    // The second pass asks only for what changed since the first, and refetches no signal.
    expect(fake.callsOf('getmeas').at(-1)?.params.lastupdate).toBe(String(Date.parse('2026-06-15T12:00:00Z') / 1000 - 60));
    expect(fake.state.calls.filter((c) => c.path === '/v2/heart' && c.action === 'get')).toHaveLength(1);

    const newest = Number(fake.state.measuregrps[0]?.grpid);
    clock.t = new Date(clock.t.getTime() + 3_600_000);
    fake.modifyGroup(newest, [{ value: 81500, type: 1, unit: -3 }]);
    await withingsAdapter.sync(ctx);
    expect(ctx.db.query('SELECT type, value FROM body_measures WHERE group_id = ?').all(String(newest))).toEqual([
      { type: 1, value: 81500 },
    ]);
    expect(resolvedWeights(ctx.db, 1)[0]?.kg).toBe(81.5);
  });

  test('sleep score and daily steps are readable as daily measures; several rows a day never add up', async () => {
    const { ctx, fake } = await connected();
    // A nap that night: shorter, so the night's score stays the long sleep's.
    fake.state.sleepSummaries.push({
      id: 799,
      date: '2026-06-01',
      data: { total_sleep_time: 1_800, sleep_score: 40 },
      modified: FAKE_BASE_S,
    });
    // A second device on the same day: the larger count is kept, not the sum.
    fake.state.activities.push({ date: '2026-06-01', hash_deviceid: 'phone-1', steps: 7000, modified: FAKE_BASE_S });
    await withingsAdapter.sync(ctx);
    expect(ctx.db.query("SELECT day, sleep_score, steps FROM daily_scores WHERE source = 'withings' ORDER BY day").all()).toEqual([
      { day: '2026-05-30', sleep_score: null, steps: 8002 },
      { day: '2026-05-31', sleep_score: 81, steps: 8001 },
      { day: '2026-06-01', sleep_score: 80, steps: 8000 },
    ]);
  });

  test('a run stopped by a rate limit still makes what it fetched readable', async () => {
    // Four measure pages, activity, workouts and sleep summaries; the heart list is refused.
    const { ctx } = await connected({ rateLimitAfter: 7 });
    await syncSource(ctx, 'withings');
    expect(lastRun(ctx).ok).toBe(0);
    expect(count(ctx, "SELECT count(*) AS n FROM daily_scores WHERE source = 'withings' AND sleep_score IS NOT NULL")).toBe(2);
  });

  test('a rate limit fails the run with a resume message; the next run continues where it stopped', async () => {
    const { ctx, fake } = await connected({ rateLimitAfter: 2 });
    await syncSource(ctx, 'withings');
    expect(lastRun(ctx)).toEqual({
      ok: 0,
      message: 'Withings rate limit reached; the sync resumes where it stopped next time',
    });
    expect(count(ctx, "SELECT count(*) AS n FROM raw_records WHERE kind = 'measure_group'")).toBe(20);

    fake.state.rateLimitAfter = undefined;
    const before = fake.callsOf('getmeas').length;
    await syncSource(ctx, 'withings');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    const resumed = fake.callsOf('getmeas').slice(before);
    expect(resumed.map((c) => `${c.params.lastupdate}@${c.params.offset}`)).toEqual(['0@20', '0@30']);
    expect(resolvedWeights(ctx.db, 30)).toHaveLength(30);
  });

  test('history windows use only the budget left and the run says how many days remain', async () => {
    const { ctx, fake } = await connected({ activityDays: 200, pageSize: 100 });
    await syncSource(ctx, 'withings');
    const windowCalls = fake.callsOf('getintradayactivity').length;
    const dataCalls = fake.state.calls.filter((c) => c.path !== '/v2/oauth2').length;
    expect(dataCalls).toBe(REQUEST_BUDGET_PER_RUN);
    // 200 days of activity up to the base date, plus the 14 days to "today".
    expect(lastRun(ctx)).toEqual({ ok: 1, message: `history backfill: ${214 - windowCalls} days left` });

    // The next run picks up the day after the last one fetched.
    const lastDay = Number(fake.callsOf('getintradayactivity').at(-1)?.params.startdate);
    await syncSource(ctx, 'withings');
    expect(Number(fake.callsOf('getintradayactivity')[windowCalls]?.params.startdate)).toBe(lastDay + 86_400);
  });

  test('an account with no daily summaries walks no history windows', async () => {
    const { ctx, fake } = await connected({ activityDays: 0 });
    fake.state.sleepSummaries = [];
    await withingsAdapter.sync(ctx);
    expect(fake.callsOf('getintradayactivity')).toHaveLength(0);
    expect(fake.callsOf('get').filter((c) => c.path === '/v2/sleep')).toHaveLength(0);
  });
});
