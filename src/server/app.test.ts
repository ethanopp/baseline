import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActivityYear } from './analytics/activity';
import type { CardioPage } from './analytics/cardio';
import type { KpiFigures } from './analytics/overview';
import type { EffortByMovement } from './analytics/effort-by-movement';
import type { MovementProgress, MovementRow } from './analytics/movements';
import { seedMergeSessions } from './analytics/merge.fixture';
import type { WorkoutDetail, WorkoutHistory } from './analytics/workouts';
import { createApp } from './app';
import { writeSettings } from './settings';
import { daysUsed, openDb, replaceStrengthSets, upsertDailyScores, upsertMovement, upsertRaw, upsertWorkoutSummary } from './db';
import { ADAPTERS, SOURCES, type SourceAdapter, type SourceEnv, type SourceId, type SourceStatus } from './sources';
import { withingsAdapter } from './sources/withings';
import { tonalAdapter } from './sources/tonal';
import { FAKE_OURA_ENV, fakeOura } from './sources/oura.fake';
import { FAKE_TONAL_PASSWORD, FAKE_TONAL_USERNAME, fakeTonal } from './sources/tonal.fake';
import { FAKE_WITHINGS_ENV, fakeWithings } from './sources/withings.fake';

const dirs: string[] = [];
const cleanups: (() => unknown)[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-app-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const undo of cleanups.splice(0).reverse()) await undo();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function ctxFor(db: Database, env: SourceEnv = {}, fake = fakeWithings({ now: () => NOW })) {
  return { db, env, fetch: fake.fetch, now: () => NOW, sleep: async () => {} };
}

/** Connect → approve (the fake) → back at the callback, carrying the state cookie. */
async function connect(app: ReturnType<typeof createApp>, code = 'good-code', id: SourceId = 'withings'): Promise<Response> {
  const start = await app.request(`/api/sources/${id}/connect`);
  const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
  const cookie = (start.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return app.request(`/api/sources/${id}/callback?code=${code}&state=${state}`, { headers: { cookie } });
}

async function statusOf(app: ReturnType<typeof createApp>, id: SourceId): Promise<SourceStatus | undefined> {
  const sources = (await (await app.request('/api/sources')).json()) as SourceStatus[];
  return sources.find((s) => s.id === id);
}

/** Polls the statuses, as the screen does, until that source's sync has ended. */
async function syncEnded(app: ReturnType<typeof createApp>, id: SourceId): Promise<SourceStatus | undefined> {
  const until = Date.now() + 5_000;
  for (;;) {
    const status = await statusOf(app, id);
    if (!status?.syncing) return status;
    if (Date.now() > until) throw new Error(`the ${id} sync did not end`);
    await Bun.sleep(10);
  }
}

describe('app', () => {
  test('GET /health answers 200 ok', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/health');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  test('GET /api/sources lists every source, none connected, in order', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/api/sources');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; connected: boolean }[];
    expect(body.map((s) => s.id)).toEqual(SOURCES.map((s) => s.id));
    expect(body.every((s) => !s.connected)).toBe(true);
  });

  test('POST /api/opened records a day of use', async () => {
    const db = openDb(tempDir());
    const res = await createApp(ctxFor(db)).request('/api/opened', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(daysUsed(db)).toBe(1);
  });

  test('POST /api/opened answers 500 when the write fails', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    db.close();
    const error = console.error;
    console.error = () => {};
    try {
      const res = await app.request('/api/opened', { method: 'POST' });
      expect(res.status).toBe(500);
    } finally {
      console.error = error;
    }
  });

  test('GET /api/activity is null until a connected source records a workout', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    const get = async () => (await app.request('/api/activity')).json() as Promise<ActivityYear | null>;
    upsertWorkoutSummary(db, {
      source: 'oura',
      vendorId: 'w1',
      startedAt: new Date(NOW.getTime() - 600_000).toISOString(),
      endedAt: NOW.toISOString(),
      kind: 'workout',
      workoutType: 'other',
      name: null,
      durationS: 600,
      calories: null,
      distanceM: null,
      avgHr: null,
      maxHr: null,
      output: null,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries: null,
      intensity: null,
    });
    expect(await get()).toBeNull();
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    expect((await get())?.days.at(-1)?.workouts).toHaveLength(1);
  });

  test('GET /api/strength reads stored data: scores are null while Tonal is not connected', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    upsertDailyScores(db, { source: 'tonal', day: '2026-06-14', strength: 487.4 });
    const get = async () =>
      (await app.request('/api/strength')).json() as Promise<{ ranges: { id: string }[]; training: unknown; scores: unknown }>;
    const before = await get();
    expect(before.ranges.map((r) => r.id)).toEqual(['30d', '90d', '1y', 'all']);
    expect(before.training).toBeNull();
    expect(before.scores).toBeNull();
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('tonal', NOW.toISOString());
    expect((await get()).scores).toMatchObject({ history: [{ overall: 487.4 }], tiles: [{ region: 'overall' }] });
  });

  test('GET /api/strength?region= narrows to a region it knows; any other value is every region', async () => {
    const app = createApp(ctxFor(openDb(tempDir())));
    const region = async (query: string) => ((await (await app.request(`/api/strength${query}`)).json()) as { region: unknown }).region;
    expect(await region('?region=lower')).toBe('lower');
    expect(await region('?region=bogus')).toBeNull();
    expect(await region('')).toBeNull();
  });

  test('GET /api/body reads the connected sources only', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    db.query(
      "INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', 'g', 76, ?, 352, -1)",
    ).run(NOW.toISOString());
    const get = async () =>
      (await app.request('/api/body')).json() as Promise<{ ranges: { id: string }[]; measures: { id: string; points: unknown }[] }>;
    const before = await get();
    expect(before.ranges.map((r) => r.id)).toEqual(['30d', '90d', '1y', 'all']);
    expect(before.measures).toEqual([]);
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('withings', NOW.toISOString());
    expect((await get()).measures).toMatchObject([{ id: 'muscleMass', points: [{ value: 35.2 }] }]);
  });

  test('GET /api/weekly reads the connected sources only', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    upsertDailyScores(db, { source: 'oura', day: '2026-06-14', sleep: 80 });
    const get = async () => (await app.request('/api/weekly')).json() as Promise<{ columns: { id: string }[] } | null>;
    expect(await get()).toBeNull();
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    expect((await get())?.columns.map((c) => c.id)).toEqual(['sleepScore']);
  });

  test('unknown /api routes are 404, not the UI', async () => {
    const dir = tempDir();
    await Bun.write(join(dir, 'index.html'), '<html>ui</html>');
    const app = createApp(ctxFor(openDb(tempDir())), { staticDir: dir });
    expect((await app.request('/api/nope')).status).toBe(404);
    const page = await app.request('/');
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('<html>ui</html>');
  });

  test('the logo is served as an SVG, not as the UI', async () => {
    const dir = tempDir();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    await Bun.write(join(dir, 'index.html'), '<html>ui</html>');
    await Bun.write(join(dir, 'logo.svg'), svg);
    const res = await createApp(ctxFor(openDb(tempDir())), { staticDir: dir }).request('/logo.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toStartWith('image/svg+xml');
    expect(await res.text()).toBe(svg);
  });
});

describe('connecting Tonal with a password', () => {
  const post = (app: ReturnType<typeof createApp>, id: string, body: unknown) =>
    app.request(`/api/sources/${id}/connect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  test('the form connects Tonal, answers with the statuses and starts a sync', async () => {
    const fake = fakeTonal();
    const app = createApp({ ...ctxFor(openDb(tempDir())), fetch: fake.fetch });
    const res = await post(app, 'tonal', { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD });
    expect(res.status).toBe(200);
    const tonal = ((await res.json()) as SourceStatus[]).find((s) => s.id === 'tonal');
    expect(tonal).toMatchObject({ connected: true, syncing: true });
    expect(await syncEnded(app, 'tonal')).toMatchObject({ lastError: null, lastSuccessfulSyncAt: NOW.toISOString() });
  });

  test('a refused sign-in answers 400 with the reason, and a bad body asks for both fields', async () => {
    const app = createApp({ ...ctxFor(openDb(tempDir())), fetch: fakeTonal().fetch });
    const wrong = await post(app, 'tonal', { username: FAKE_TONAL_USERNAME, password: 'wrong' });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "Tonal didn't accept that email and password; check them and try again" });
    for (const body of [{}, { username: FAKE_TONAL_USERNAME }, { username: '', password: 'x' }, { username: 1, password: 2 }]) {
      const res = await post(app, 'tonal', body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Enter your email and password' });
    }
    expect((await statusOf(app, 'tonal'))?.connected).toBe(false);
  });

  test('an OAuth source, or one without an adapter, has no password route', async () => {
    const app = createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV));
    expect((await post(app, 'withings', { username: 'a', password: 'b' })).status).toBe(404);
    expect((await post(app, 'strava', { username: 'a', password: 'b' })).status).toBe(404);
  });
});

describe('disconnecting a source', () => {
  const disconnect = (app: ReturnType<typeof createApp>, id: string) =>
    app.request(`/api/sources/${id}/disconnect`, { method: 'POST' });

  test('Tonal stops being connected and its workouts leave the pages; its records stay and show again once reconnected', async () => {
    const db = openDb(tempDir());
    const app = createApp({ ...ctxFor(db), fetch: fakeTonal().fetch });
    const signIn = async () => {
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD }),
      };
      expect((await app.request('/api/sources/tonal/connect', init)).status).toBe(200);
      await syncEnded(app, 'tonal');
    };
    const listed = async () => ((await (await app.request('/api/workouts')).json()) as WorkoutHistory).workouts.map((w) => w.id);
    const stored = () => ['raw_records', 'workout_summaries'].map((t) => db.query(`SELECT * FROM ${t}`).all());

    await signIn();
    const [workouts, records] = [await listed(), stored()];
    expect(workouts.length).toBeGreaterThan(0);

    const res = await disconnect(app, 'tonal');
    expect(res.status).toBe(200);
    expect(((await res.json()) as SourceStatus[]).find((s) => s.id === 'tonal')?.connected).toBe(false);
    expect(db.query('SELECT * FROM connections').all()).toEqual([]);
    expect(await listed()).toEqual([]);
    expect(stored()).toEqual(records);

    await signIn();
    expect(await listed()).toEqual(workouts);
  });

  test('works with its variables missing, and again when already disconnected; an unknown source is 404', async () => {
    const db = openDb(tempDir());
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('withings', NOW.toISOString());
    const app = createApp(ctxFor(db));
    expect((await statusOf(app, 'withings'))?.connected).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect((await disconnect(app, 'withings')).status).toBe(200);
      expect((await statusOf(app, 'withings'))?.connected).toBe(false);
    }
    expect((await disconnect(app, 'strava')).status).toBe(404);
  });
});

describe('connecting Withings', () => {
  test('the callback answers HEAD and a bare GET with 200, for the registration check', async () => {
    const app = createApp(ctxFor(openDb(tempDir())));
    expect((await app.request('/api/sources/withings/callback', { method: 'HEAD' })).status).toBe(200);
    const get = await app.request('/api/sources/withings/callback');
    expect(get.status).toBe(200);
    expect(await get.text()).toBe('ok');
  });

  test('with no credentials, connect answers 400 naming the variables to add', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/api/sources/withings/connect');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      missingEnv: ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'],
    });
  });

  test('sources without an adapter, or that sign in with a password, have no OAuth connect route', async () => {
    const app = createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV));
    expect((await app.request('/api/sources/strava/connect')).status).toBe(404);
    expect((await app.request('/api/sources/tonal/connect')).status).toBe(404);
    expect((await app.request('/api/sources/tonal/callback?code=x&state=y')).status).toBe(404);
    expect((await app.request('/api/sources/nope/sync', { method: 'POST' })).status).toBe(404);
  });

  test('with credentials, connect redirects to Withings and sets a state cookie', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV)).request('/api/sources/withings/connect');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe('https://account.withings.com/oauth2_user/authorize2');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`oauth_state=${location.searchParams.get('state')}`);
    expect(cookie).toContain('HttpOnly');
  });

  test('a callback whose state does not match is refused and connects nothing', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db, FAKE_WITHINGS_ENV));
    const res = await app.request('/api/sources/withings/callback?code=good-code&state=forged', {
      headers: { cookie: 'oauth_state=real' },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toStartWith('/?connect_error=');
    expect(res.headers.get('location')).toEndWith('#settings');
    expect(db.query('SELECT count(*) AS n FROM connections').get()).toEqual({ n: 0 });
  });

  test('a refused approval comes back as connect_error', async () => {
    const fake = fakeWithings({ now: () => NOW, denyCode: 'denied' });
    const app = createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV, fake));
    const res = await connect(app, 'denied');
    expect(decodeURIComponent(res.headers.get('location') ?? '')).toContain('Withings: invalid code');
  });

  test('connect, sync, and the 30 newest weights are still there after a restart', async () => {
    const dir = tempDir();
    const fake = fakeWithings({ now: () => NOW });
    const db = openDb(dir);
    const app = createApp(ctxFor(db, FAKE_WITHINGS_ENV, fake));

    const back = await connect(app);
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/#settings');

    const synced = await app.request('/api/sources/withings/sync', { method: 'POST' });
    expect(synced.status).toBe(200);
    const withings = await syncEnded(app, 'withings');
    expect(withings).toMatchObject({ connected: true, lastError: null, lastSuccessfulSyncAt: NOW.toISOString() });
    db.close();

    const again = createApp(ctxFor(openDb(dir), FAKE_WITHINGS_ENV, fake));
    const weights = (await (await again.request('/api/weights')).json()) as unknown[];
    expect(weights).toHaveLength(30);
    const sources = (await (await again.request('/api/sources')).json()) as SourceStatus[];
    expect(sources.find((s) => s.id === 'withings')?.connected).toBe(true);
  });
});

describe('connecting Oura', () => {
  test('connect, approve, and the first sync runs by itself and ends in a freshness line', async () => {
    const app = createApp({ db: openDb(tempDir()), env: FAKE_OURA_ENV, fetch: fakeOura().fetch, now: () => NOW, sleep: async () => {} });
    const start = await app.request('/api/sources/oura/connect');
    expect(start.status).toBe(302);
    expect(start.headers.get('location')).toStartWith('https://cloud.ouraring.com/oauth/authorize?');

    const back = await connect(app, 'good-code', 'oura');
    expect(back.headers.get('location')).toBe('/#settings');
    expect(await syncEnded(app, 'oura')).toMatchObject({
      connected: true,
      lastError: null,
      lastSuccessfulSyncAt: NOW.toISOString(),
    });
  });

  test("GET /api/workouts lists the synced Oura workouts newest first, filters by type and refuses an unknown type", async () => {
    const db = openDb(tempDir());
    const app = createApp({ db, env: FAKE_OURA_ENV, fetch: fakeOura().fetch, now: () => NOW, sleep: async () => {} });
    const list = async (query = '') => (await app.request(`/api/workouts${query}`)).json() as Promise<WorkoutHistory>;
    expect(await list()).toEqual({ workouts: [], more: false, sources: [] });

    await connect(app, 'good-code', 'oura');
    await syncEnded(app, 'oura');
    const all = await list();
    expect(all.workouts.map((w) => [w.id, w.name, w.workoutType, w.durationS, w.sources[0]?.label])).toEqual([
      ['oura:w-lift', 'Upper body', 'strength', 3000, 'Oura'],
      ['oura:w-run', 'Running', 'cardio', 2700, 'Oura'],
      ['oura:w-yoga', 'Yoga', 'other', 1800, 'Oura'],
    ]);
    expect(all.more).toBe(false);
    expect((await list('?type=cardio')).workouts.map((w) => w.id)).toEqual(['oura:w-run']);
    expect((await list('?source=oura&type=cardio')).workouts.map((w) => w.id)).toEqual(['oura:w-run']);
    expect((await list('?source=tonal')).workouts).toEqual([]);
    expect((await app.request('/api/workouts?source=strava')).status).toBe(400);

    const bad = await app.request('/api/workouts?type=bogus');
    expect(bad.status).toBe(400);
    expect(typeof ((await bad.json()) as { error: unknown }).error).toBe('string');
  });

  /** The app with an Oura run on each of these days before NOW. */
  function runsApp(daysAgo: readonly number[]) {
    const db = openDb(tempDir());
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    for (const n of daysAgo) {
      const start = new Date(NOW.getTime() - n * 86_400_000).toISOString();
      upsertWorkoutSummary(db, {
        source: 'oura',
        vendorId: `w${n}`,
        startedAt: start,
        endedAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
        kind: 'running',
        workoutType: 'cardio',
        name: null,
        durationS: 1800,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
      });
    }
    return createApp(ctxFor(db));
  }

  test('GET /api/workouts shows 20 at first and the rest with ?pages=2', async () => {
    const app = runsApp([...Array(25).keys()]);
    const list = async (query = '') => (await app.request(`/api/workouts${query}`)).json() as Promise<WorkoutHistory>;
    const first = await list();
    expect([first.workouts.length, first.more]).toEqual([20, true]);
    const both = await list('?pages=2');
    expect([both.workouts.length, both.more]).toEqual([25, false]);
  });

  test('GET /api/workouts takes a ?range=, 90 days without one, and refuses an unknown one', async () => {
    const app = runsApp([1, 45, 200]);
    const ids = async (query: string) => ((await (await app.request(`/api/workouts${query}`)).json()) as WorkoutHistory).workouts.map((w) => w.id);
    expect(await ids('?range=30d')).toEqual(['oura:w1']);
    expect(await ids('')).toEqual(['oura:w1', 'oura:w45']);
    expect(await ids('?range=all')).toEqual(['oura:w1', 'oura:w45', 'oura:w200']);
    const bad = await app.request('/api/workouts?range=2y');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Unknown range: 2y' });
  });
});

describe('movements', () => {
  /** Bench Press at 20 kg 40 days ago and 25 kg 10 days ago, Tonal's one-rep max; Tonal connected unless said. */
  function movementsApp(connected = true) {
    const db = openDb(tempDir());
    if (connected) db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('tonal', NOW.toISOString());
    upsertMovement(db, { source: 'tonal', vendorId: 'bench', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null });
    for (const [daysAgo, kg] of [[40, 20], [10, 25]] as const) {
      const startedAt = new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
      replaceStrengthSets(db, 'tonal', `act-${daysAgo}`, [{ movementId: 'bench', startedAt, weightKg: kg - 5, volumeKg: (kg - 5) * 20, reps: 10, oneRepMaxKg: kg, durationS: null }]);
    }
    return createApp(ctxFor(db));
  }

  test('GET /api/movements lists them; GET /api/movements/:id charts one over the range asked for', async () => {
    const app = movementsApp();
    const list = (await (await app.request('/api/movements')).json()) as MovementRow[];
    expect(list.map((m) => [m.id, m.name, m.basis, m.currentKg, m.change['30d']])).toEqual([
      ['bench', 'Bench Press', 'tonal-1rm', 25, { change: 25, against: 'start' }],
    ]);
    const byDefault = (await (await app.request('/api/movements/bench')).json()) as MovementProgress;
    expect([byDefault.range, byDefault.sessions, byDefault.changeKg, byDefault.changePct]).toEqual(['90d', 2, 5, 25]);
    const month = (await (await app.request('/api/movements/bench?range=30d')).json()) as MovementProgress;
    expect([month.range, month.sessions, month.changeKg, month.changePct]).toEqual(['30d', 1, 5, 25]);
  });

  test('GET /api/movements?region= keeps the region of the first listed muscle; any other value is every region', async () => {
    const app = movementsApp();
    const ids = async (query: string) => ((await (await app.request(`/api/movements${query}`)).json()) as MovementRow[]).map((m) => m.id);
    expect(await ids('?region=upper')).toEqual(['bench']);
    expect(await ids('?region=lower')).toEqual([]);
    expect(await ids('?region=bogus')).toEqual(['bench']);
  });

  test('an unknown range answers 400, an unknown movement 404', async () => {
    const app = movementsApp();
    const bad = await app.request('/api/movements/bench?range=2y');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Unknown range: 2y' });
    expect((await app.request('/api/movements/nope')).status).toBe(404);
  });

  test('GET /api/effort-by-movement: JSON null (not an error) with no estimates, the movements once a set has one', async () => {
    const app = movementsApp();
    const none = await app.request('/api/effort-by-movement');
    expect(none.status).toBe(200);
    expect(await none.json()).toBeNull();
    const db = openDb(tempDir());
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('tonal', NOW.toISOString());
    upsertRaw(db, {
      source: 'tonal',
      kind: 'workout_activity',
      vendorId: 'act-1',
      payload: { id: 'act-1', beginTime: NOW.toISOString(), workoutSetActivity: [{ movementId: 'bench', repCount: 10, repsInReserve: 0 }] },
      fetchedAt: NOW,
    });
    tonalAdapter.normalize?.(db);
    const effort = (await (await createApp(ctxFor(db)).request('/api/effort-by-movement')).json()) as EffortByMovement;
    expect(effort.movements.map((m) => [m.id, m.sets, m.max])).toEqual([['bench', 1, 1]]);
    // A movement with no muscles shows under every region only; `?region=bogus` is every region.
    expect(await (await createApp(ctxFor(db)).request('/api/effort-by-movement?region=upper')).json()).toBeNull();
    expect(await (await createApp(ctxFor(db)).request('/api/effort-by-movement?region=bogus')).json()).toEqual(effort);
  });

  test('without Tonal connected the list is empty and a movement is not found', async () => {
    const app = movementsApp(false);
    expect(await (await app.request('/api/movements')).json()).toEqual([]);
    expect((await app.request('/api/movements/bench')).status).toBe(404);
  });
});

describe('syncing on demand', () => {
  /**
   * Stand in a connected adapter for Oura whose vendor answers only when released, so a
   * sync can be made to run as long as a test likes. Released at cleanup, so no run leaks.
   */
  function slowVendor(db: Database) {
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    const vendor = { calls: 0, release };
    const before = ADAPTERS.oura;
    const sync: SourceAdapter['sync'] = async () => {
      vendor.calls++;
      await answered;
      return { message: null };
    };
    ADAPTERS.oura = { ...withingsAdapter, id: 'oura', requiredEnv: [], sync };
    cleanups.push(() => {
      release();
      ADAPTERS.oura = before;
    });
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    return vendor;
  }

  /** The POST, or a failure after 1 s: a sync that is waited for fails the test, not hangs it. */
  async function pressSync(app: ReturnType<typeof createApp>): Promise<SourceStatus | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('POST /sync waited for the sync')), 1_000);
    });
    const res = await Promise.race([app.request('/api/sources/oura/sync', { method: 'POST' }), timeout]).finally(
      () => clearTimeout(timer),
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as SourceStatus[]).find((s) => s.id === 'oura');
  }

  test('Sync answers at once while a slow sync runs, then shows the result', async () => {
    const db = openDb(tempDir());
    const vendor = slowVendor(db);
    const app = createApp(ctxFor(db));

    const pressed = { syncing: true, lastError: null, lastSuccessfulSyncAt: null };
    expect(await pressSync(app)).toMatchObject(pressed);
    // Pressed again during the run: answers at once and joins it.
    expect(await pressSync(app)).toMatchObject(pressed);
    expect(vendor.calls).toBe(1);

    vendor.release();
    expect(await syncEnded(app, 'oura')).toMatchObject({
      syncing: false,
      lastError: null,
      lastSuccessfulSyncAt: NOW.toISOString(),
    });
  });
});

describe('settings', () => {
  const put = (app: ReturnType<typeof createApp>, body: string) =>
    app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
  const get = async (app: ReturnType<typeof createApp>) => (await app.request('/api/settings')).json();

  test('pounds with nothing saved; kilograms once chosen, and still after a restart', async () => {
    const dir = tempDir();
    const db = openDb(dir);
    const app = createApp(ctxFor(db));
    expect(await get(app)).toEqual({ units: 'lb', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
    const res = await put(app, JSON.stringify({ units: 'kg' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ units: 'kg', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
    expect(await get(app)).toEqual({ units: 'kg', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
    db.close();

    const again = openDb(dir);
    cleanups.push(() => again.close());
    expect(await get(createApp(ctxFor(again)))).toEqual({ units: 'kg', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
  });

  test('a max heart rate or a birthday is saved and read back, and clearing it sets it back to none', async () => {
    const app = createApp(ctxFor(openDb(tempDir())));
    for (const maxHeartRate of [{ kind: 'max', bpm: 186 }, { kind: 'birthday', date: '1985-02-28' }, null]) {
      const res = await put(app, JSON.stringify({ maxHeartRate }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ maxHeartRate });
      expect(await get(app)).toMatchObject({ maxHeartRate });
    }
  });

  test('an invalid change is refused with a reason and changes nothing', async () => {
    const app = createApp(ctxFor(openDb(tempDir())));
    for (const body of [JSON.stringify({ units: 'stone' }), 'not json']) {
      const res = await put(app, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBeTruthy();
    }
    expect(await get(app)).toEqual({ units: 'lb', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
  });
});

describe("a workout's sheet, split and merge", () => {
  const connectAll = (db: Database, ids: SourceId[]) => {
    for (const id of ids) db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(id, NOW.toISOString());
  };
  const path = (id: string, action = '') => `/api/workouts/${encodeURIComponent(id)}${action}`;
  const post = (app: ReturnType<typeof createApp>, url: string, body?: unknown) =>
    app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  test('GET answers the sheet or 404; split and merge answer ok, or refuse with a reason', async () => {
    const db = openDb(tempDir());
    seedMergeSessions(db);
    connectAll(db, ['oura', 'peloton', 'tonal']);
    const app = createApp(ctxFor(db));
    const detail = (await (await app.request(path('oura:s1'))).json()) as WorkoutDetail;
    expect(detail).toMatchObject({ id: 'oura:s1', merge: { canSplit: true } });
    expect((await app.request(path('oura:nope'))).status).toBe(404);

    expect(await (await post(app, path('oura:s1', '/split'))).json()).toEqual({ ok: true });
    expect(((await (await app.request(path('oura:s1'))).json()) as WorkoutDetail).merge?.canSplit).toBe(false);
    const again = await post(app, path('oura:s1', '/split'));
    expect(again.status).toBe(400);

    const shared = await post(app, path('oura:s4', '/merge'), { with: 'oura:s1' });
    expect(shared.status).toBe(400);
    expect(await shared.json()).toEqual({ error: 'Only workouts from different sources can be merged' });
    expect((await post(app, path('oura:s4', '/merge'), {})).status).toBe(400);
    expect((await post(app, path('oura:s4', '/merge'), { with: 'peloton:nope' })).status).toBe(404);
    expect(await (await post(app, path('oura:s4', '/merge'), { with: 'peloton:s5' })).json()).toEqual({ ok: true });
    const merged = (await (await app.request(path('oura:s4'))).json()) as WorkoutDetail;
    expect(merged.merge?.sources.map((s) => s.id)).toEqual(['oura', 'peloton']);
  });

  test('below two sources that record workouts there is no split or merge, and no sheet without a source part', async () => {
    const db = openDb(tempDir());
    seedMergeSessions(db);
    connectAll(db, ['oura', 'withings']);
    const app = createApp(ctxFor(db));
    expect((await app.request(path('oura:s1'))).status).toBe(404);
    expect((await post(app, path('oura:s1', '/split'))).status).toBe(404);
    expect((await post(app, path('oura:s4', '/merge'), { with: 'oura:s1' })).status).toBe(404);
    const history = (await (await app.request('/api/workouts')).json()) as WorkoutHistory;
    expect(history.workouts).toHaveLength(4);
    expect(history.workouts.some((w) => w.opens)).toBe(false);
  });
});

describe('workout types', () => {
  test('lists the kinds of connected sources; unticking one is saved', async () => {
    const db = openDb(tempDir());
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    for (const [vendorId, kind] of [
      ['w1', 'running'],
      ['w2', 'walking'],
    ] as const) {
      upsertWorkoutSummary(db, {
        source: 'oura',
        vendorId,
        startedAt: NOW.toISOString(),
        endedAt: NOW.toISOString(),
        kind,
        workoutType: 'cardio',
        name: null,
        durationS: 600,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
      });
    }
    const app = createApp(ctxFor(db));
    expect(await (await app.request('/api/workout-kinds')).json()).toEqual([
      { key: 'running', label: 'Running' },
      { key: 'walking', label: 'Walking' },
    ]);
    const put = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ excludedKinds: ['walking'] }),
    });
    expect(await put.json()).toMatchObject({ excludedKinds: ['walking'] });
    expect(await (await app.request('/api/settings')).json()).toMatchObject({ excludedKinds: ['walking'] });
  });

  test("/api/muscle-names lists the connected sources' muscle names only", async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-1', name: 'Bench', muscleGroups: ['Chest', 'Serratus'], equipment: null });
    expect(await (await app.request('/api/muscle-names')).json()).toEqual([]);
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('tonal', NOW.toISOString());
    expect(await (await app.request('/api/muscle-names')).json()).toEqual([
      { key: 'chest', label: 'Chest', sourceLabels: ['Tonal'] },
      { key: 'serratus', label: 'Serratus', sourceLabels: ['Tonal'] },
    ]);
  });

  test('/api/workout-types lists the types the connected sources record, unticked kinds included', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
    expect(await (await app.request('/api/workout-types')).json()).toEqual([]);
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    upsertWorkoutSummary(db, {
      source: 'oura',
      vendorId: 'w1',
      startedAt: new Date(NOW.getTime() - 600_000).toISOString(),
      endedAt: NOW.toISOString(),
      kind: 'walking',
      workoutType: 'cardio',
      name: null,
      durationS: 600,
      calories: null,
      distanceM: null,
      avgHr: null,
      maxHr: null,
      output: null,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries: null,
      intensity: null,
    });
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(await (await app.request('/api/workout-types')).json()).toEqual(['cardio']);
  });

  test('/api/cardio gives the Cardio page: every range, a line per type with enough counted workouts', async () => {
    const db = openDb(tempDir());
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    for (const [i, output] of [200, 220, 240].entries()) {
      const start = NOW.getTime() - (i * 7 + 1) * 86_400_000;
      upsertWorkoutSummary(db, {
        source: 'oura',
        vendorId: `w${i}`,
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 600_000).toISOString(),
        kind: 'walking',
        workoutType: 'cardio',
        name: null,
        durationS: 600,
        calories: null,
        distanceM: null,
        avgHr: 100,
        maxHr: null,
        output,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
      });
    }
    const app = createApp(ctxFor(db));
    const page = (await (await app.request('/api/cardio')).json()) as CardioPage;
    expect(page.ranges.map((r) => r.id)).toEqual(['30d', '90d', '1y', 'all']);
    expect(page.types).toEqual([{ key: 'walking', label: 'Walking' }]);
    expect(page.lines['30d'].perBeat.map((l) => [l.key, l.workouts])).toEqual([['walking', 3]]);
    expect(page.lines['30d'].pace).toEqual([]);
  });

  test('/api/cardio?type= narrows the page; /api/cardio-effort, the Overview\'s, answers the same whatever the query', async () => {
    const db = openDb(tempDir());
    for (const source of ['oura', 'peloton']) {
      db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, NOW.toISOString());
    }
    for (const [i, [source, kind]] of ([
      ['peloton', 'cycling'],
      ['oura', 'walking'],
    ] as const).entries()) {
      upsertWorkoutSummary(db, {
        source,
        vendorId: `w${i}`,
        startedAt: `2026-06-0${i + 2}T10:00:00Z`,
        endedAt: `2026-06-0${i + 2}T10:30:00Z`,
        kind,
        workoutType: 'cardio',
        name: null,
        durationS: 1800,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: [[0, 150]],
        intensity: null,
      });
    }
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
    const app = createApp(ctxFor(db));
    const page = async (q: string) => (await (await app.request(`/api/cardio${q}`)).json()) as CardioPage;
    const count = (p: CardioPage) => p.figures['30d'].workouts.find((t) => t.id === 'workouts')?.value;
    expect(count(await page(''))).toBe(2);
    expect((await page('?type=bike')).filter.type).toBe('bike');
    expect(count(await page('?type=bike'))).toBe(1);
    expect(count(await page('?type=rowing'))).toBe(2);
    const effort = async (q: string) => (await app.request(`/api/cardio-effort${q}`)).json();
    const all = await effort('');
    expect(all).not.toBeNull();
    expect(await effort('?type=bike')).toEqual(all);
  });
});

describe('measure sources', () => {
  /** Oura and Withings connected, both with a sleep score for the same day. */
  function bothConnected(db: Database) {
    for (const source of ['oura', 'withings']) {
      db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, NOW.toISOString());
    }
    upsertDailyScores(db, { source: 'oura', day: '2026-06-14', sleep: 85 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-14', sleep: 70 });
  }
  const put = (app: ReturnType<typeof createApp>, measure: string, body: string) =>
    app.request(`/api/measure-sources/${measure}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body,
    });
  const order = async (app: ReturnType<typeof createApp>) =>
    ((await (await app.request('/api/measure-sources')).json()) as { id: string; sources: { id: string }[] }[]).map(
      (m) => [m.id, m.sources.map((s) => s.id)],
    );
  const sleep = async (app: ReturnType<typeof createApp>) =>
    ((await (await app.request('/api/measures')).json()) as { sleepScore: unknown }).sleepScore;

  test('the KPI bar reads the connected sources: tiles only for them', async () => {
    const db = openDb(tempDir());
    upsertDailyScores(db, { source: 'oura', day: '2026-06-14', sleep: 85 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-14', sleep: 70 });
    const app = createApp(ctxFor(db));
    const kpis = async () =>
      (
        (await (await app.request('/api/kpis')).json()) as KpiFigures
      ).sections['30d']
        .flatMap((s) => s.tiles)
        .map((t) => [t.id, t.value, t.source?.id ?? null]);
    expect(await kpis()).toEqual([]);
    bothConnected(db);
    expect(await kpis()).toEqual([['sleepScore', 85, 'oura']]);
  });

  test('nothing connected: nothing to rank, even with stored data from both', async () => {
    const db = openDb(tempDir());
    upsertDailyScores(db, { source: 'oura', day: '2026-06-14', sleep: 85 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-14', sleep: 70 });
    expect(await order(createApp(ctxFor(db)))).toEqual([]);
  });

  test('moving Withings first changes the sleep value at once, and it stays after a restart', async () => {
    const dir = tempDir();
    const db = openDb(dir);
    bothConnected(db);
    const app = createApp(ctxFor(db));
    expect(await order(app)).toEqual([['sleepScore', ['oura', 'withings']]]);
    expect(await sleep(app)).toEqual({ day: '2026-06-14', source: 'oura', value: 85 });

    const res = await put(app, 'sleepScore', JSON.stringify({ order: ['withings', 'oura'] }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { sources: { id: string }[] }[])[0]?.sources.map((s) => s.id)).toEqual([
      'withings',
      'oura',
    ]);
    expect(await sleep(app)).toEqual({ day: '2026-06-14', source: 'withings', value: 70 });
    db.close();

    const again = openDb(dir);
    cleanups.push(() => again.close());
    const restarted = createApp(ctxFor(again));
    expect(await order(restarted)).toEqual([['sleepScore', ['withings', 'oura']]]);
    expect(await sleep(restarted)).toEqual({ day: '2026-06-14', source: 'withings', value: 70 });
  });

  test('a bad request is refused with a reason and changes nothing', async () => {
    const db = openDb(tempDir());
    bothConnected(db);
    const app = createApp(ctxFor(db));
    for (const [measure, body] of [
      ['sleepScore', 'not json'],
      ['sleepScore', JSON.stringify({ order: ['fitbit'] })],
      ['weight', JSON.stringify({ order: ['withings', 'oura'] })],
      ['nope', JSON.stringify({ order: ['oura'] })],
    ] as const) {
      const res = await put(app, measure, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBeTruthy();
    }
    expect(await order(app)).toEqual([['sleepScore', ['oura', 'withings']]]);
  });

  test('the cardio effort chart is absent with nothing connected, and a chart once sources are connected', async () => {
    const db = openDb(tempDir());
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
    // Only Peloton's ride has heart rate, so only it is scored.
    for (const [source, withHeartRate] of [
      ['oura', false],
      ['peloton', true],
    ] as const) {
      upsertWorkoutSummary(db, {
        source,
        vendorId: `${source}-1`,
        startedAt: '2026-06-10T10:00:00Z',
        endedAt: '2026-06-10T10:30:00Z',
        kind: 'cycling',
        workoutType: 'cardio',
        name: null,
        durationS: 1800,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: withHeartRate ? [[0, 150]] : null,
        intensity: null,
      });
    }
    const app = createApp(ctxFor(db));
    const chart = async () => (await (await app.request('/api/cardio-effort')).json()) as { weeks: unknown[] } | null;
    expect(await chart()).toBeNull();

    for (const source of ['oura', 'peloton']) {
      db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, NOW.toISOString());
    }
    expect(await chart()).not.toBeNull();
  });
});
