import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activity } from '../analytics/activity';
import { movementList } from '../analytics/movements';
import { countedWorkouts } from '../analytics/workout-records';
import { workoutHistory } from '../analytics/workouts';
import { createApp } from '../app';
import { openDb, readCursor, upsertMovement, upsertRaw, writeCursor } from '../db';
import { syncSource } from '../sync';
import { type SourceContext, rebuildFromRaw, sourceStatuses } from './index';
import { PAGE_SIZE, readTonalActivity, SET_FIELDS, tonalAdapter } from './tonal';
import {
  FAKE_TONAL_NEW_WORKOUT_ID,
  FAKE_TONAL_PASSWORD,
  FAKE_TONAL_READINESS,
  FAKE_TONAL_USER_ID,
  FAKE_TONAL_USERNAME,
  type FakeTonalOptions,
  fakeTonal,
} from './tonal.fake';
import { REAL_TONAL_SET_KEYS } from './tonal.set-keys';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-tonal-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const LB = 2.20462262;
const CREDS = { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD };

function setup(opts: FakeTonalOptions = {}) {
  const fake = fakeTonal(opts);
  const ctx: SourceContext = { db: openDb(tempDir()), env: {}, fetch: fake.fetch, now: () => NOW, sleep: async () => {} };
  return { ctx, fake };
}

async function connected(opts: FakeTonalOptions = {}) {
  const s = setup(opts);
  await tonalAdapter.connect.connectWithCredentials(s.ctx, CREDS);
  return s;
}

const count = (ctx: SourceContext, sql: string) => (ctx.db.query(sql).get() as { n: number }).n;
const rawCount = (ctx: SourceContext, kind: string) =>
  count(ctx, `SELECT count(*) AS n FROM raw_records WHERE source = 'tonal' AND kind = '${kind}'`);
const raw = (ctx: SourceContext, kind: string, id: string) =>
  JSON.parse(
    (
      ctx.db
        .query("SELECT payload FROM raw_records WHERE source = 'tonal' AND kind = ? AND vendor_id = ?")
        .get(kind, id) as { payload: string }
    ).payload,
  );
const lastRun = (ctx: SourceContext) =>
  ctx.db.query('SELECT ok, message FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { ok: number; message: string | null };
/** Every stored Tonal row, so two databases can be compared whole. */
const everything = (ctx: SourceContext) => ({
  raw: ctx.db.query("SELECT kind, vendor_id, payload FROM raw_records WHERE source = 'tonal' ORDER BY kind, vendor_id").all(),
  scores: ctx.db.query('SELECT * FROM daily_scores ORDER BY day').all(),
  workouts: ctx.db.query('SELECT * FROM workout_summaries ORDER BY vendor_id').all(),
  muscles: ctx.db.query('SELECT * FROM muscle_scores ORDER BY muscle').all(),
  readiness: ctx.db.query('SELECT * FROM muscle_readiness ORDER BY muscle').all(),
  workoutSets: ctx.db.query('SELECT * FROM workout_sets ORDER BY vendor_id, idx').all(),
  sets: ctx.db.query('SELECT * FROM strength_sets ORDER BY activity_id, position').all(),
  movements: ctx.db.query('SELECT * FROM movements ORDER BY vendor_id').all(),
});
const setsOf = (ctx: SourceContext, vendorId: string) =>
  ctx.db
    .query<{ movement_id: string; muscles: string }, [string]>(
      "SELECT movement_id, muscles FROM workout_sets WHERE source = 'tonal' AND vendor_id = ? ORDER BY idx",
    )
    .all(vendorId)
    .map((r) => [r.movement_id, JSON.parse(r.muscles)]);

describe('connecting', () => {
  test('the password signs in once; the refresh token and Tonal user id are kept', async () => {
    const { ctx, fake } = await connected();
    expect(ctx.db.query('SELECT * FROM connections').get()).toEqual({
      source: 'tonal',
      connected_at: NOW.toISOString(),
      access_token: 'tonal-id-1',
      refresh_token: 'tonal-refresh-1',
      expires_at: '2026-06-16T12:00:00.000Z',
      vendor_user_id: FAKE_TONAL_USER_ID,
      scope: null,
    });
    expect(fake.state.calls.map((c) => c.query.grant_type ?? c.path)).toEqual(['password', '/v6/users/userinfo']);
  });

  test('a wrong password says so in plain words, never echoing what Tonal sent, and stores nothing', async () => {
    const { ctx } = setup();
    const err = await tonalAdapter.connect
      .connectWithCredentials(ctx, { username: FAKE_TONAL_USERNAME, password: 'hunter2-wrong' })
      .catch((e: Error) => e);
    expect((err as Error).message).toBe("Tonal didn't accept that email and password; check them and try again");
    expect(count(ctx, 'SELECT count(*) AS n FROM connections')).toBe(0);
  });

  test('a network failure gives a fixed message, never the error it caught', async () => {
    const { ctx } = setup();
    ctx.fetch = (async () => {
      throw new Error(`could not send ${JSON.stringify(CREDS)}`);
    }) as unknown as typeof fetch;
    await expect(tonalAdapter.connect.connectWithCredentials(ctx, CREDS)).rejects.toThrow(/^Tonal could not be reached$/);
  });

  test('Tonal is offered with no variables, through a credentials form with an unofficial notice', () => {
    const tonal = sourceStatuses(setup().ctx.db, {}).find((s) => s.id === 'tonal');
    expect(tonal).toMatchObject({ available: true, missingEnv: [], connect: { kind: 'credentials' } });
    expect(tonal?.connect?.kind === 'credentials' && tonal.connect.notice).toContain('unofficial');
  });
});

describe('sync', () => {
  test('stores every kind as received, with each set inline and every set field kept', async () => {
    const { ctx, fake } = await connected();
    expect(await tonalAdapter.sync(ctx)).toEqual({ message: null, error: null });
    expect({
      user: rawCount(ctx, 'user'),
      profile: rawCount(ctx, 'profile'),
      workout_activity: rawCount(ctx, 'workout_activity'),
      workout: rawCount(ctx, 'workout'),
      movement: rawCount(ctx, 'movement'),
      strength_score_history: rawCount(ctx, 'strength_score_history'),
      strength_score_current: rawCount(ctx, 'strength_score_current'),
      muscle_readiness: rawCount(ctx, 'muscle_readiness'),
    }).toEqual({
      user: 1,
      profile: 1,
      workout_activity: 3,
      workout: 3,
      movement: 4,
      strength_score_history: 3,
      strength_score_current: 1,
      muscle_readiness: 1,
    });
    // Byte for byte what the fake served, every set field and all.
    expect(raw(ctx, 'workout_activity', 'act-0000')).toEqual(fake.state.activities.find((a) => a.id === 'act-0000') as object);
    expect(raw(ctx, 'workout_activity', 'act-0000').workoutSetActivity[0]).toMatchObject({
      movementId: 'mv-bench',
      avgWeight: 60,
      repCount: 10,
      totalOnMachineVolume: 1200,
      oneRepMax: 80,
      warmUp: true,
      weightControlMode: 0,
      inconsistencyScore: -1,
      rom: 42.5,
      maxConPower: 210.5,
      repsInReserve: 2.4,
      timeUnderTension: 32.4,
    });
    expect(raw(ctx, 'workout_activity', 'act-0000').workoutSetActivity[1]).toMatchObject({
      warmUp: false,
      prescribedReps: 12,
      totalConcentricWork: 1600,
      rom: 0,
      maxConPower: 0,
      repsInReserve: null,
    });
    expect(raw(ctx, 'movement', 'mv-bench')).toMatchObject({ muscleGroups: ['Chest', 'Triceps'] });
    expect(raw(ctx, 'strength_score_current', FAKE_TONAL_USER_ID)[1]).toMatchObject({
      strengthBodyRegion: 'Upper',
      familyActivity: [{ strengthFamily: 'Chest' }, { strengthFamily: 'Back' }],
    });
  });

  test('pages through a long history, and a second sync leaves the same rows', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE * 2 + 5 });
    await tonalAdapter.sync(ctx);
    expect(fake.activityCalls().map((c) => c.headers['pg-offset'])).toEqual(['0', '100', '200']);
    expect(rawCount(ctx, 'workout_activity')).toBe(205);
    expect(readCursor(ctx.db, 'tonal', 'workout_activity')).toEqual({ offset: 205, complete: true, reconciledAt: NOW.toISOString() });
    const first = everything(ctx);

    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(everything(ctx)).toEqual(first);
    // The list is oldest first, so the walk reads only its tail, from a little before where it ended;
    // no details are fetched again.
    expect(fake.activityCalls().map((c) => c.headers['pg-offset'])).toEqual(['185']);
    expect(fake.state.calls.filter((c) => c.path.startsWith('/v6/workouts/'))).toEqual([]);
  });

  test('a workout added after a complete import arrives with its details', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    fake.addWorkout();
    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(rawCount(ctx, 'workout_activity')).toBe(PAGE_SIZE + 6);
    expect(raw(ctx, 'workout', FAKE_TONAL_NEW_WORKOUT_ID)).toMatchObject({ id: FAKE_TONAL_NEW_WORKOUT_ID });
    // One request from near the end of the list, not the whole history again.
    expect(fake.activityCalls().map((c) => c.headers['pg-offset'])).toEqual(['85']);
  });

  test("workouts an existing install missed arrive on the next sync, from the cursor it saved", async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    // What the newest-first walk left behind once it had read the list to the end.
    writeCursor(ctx.db, 'tonal', 'workout_activity', { offset: 0, complete: true });
    fake.addWorkout();
    fake.addWorkout();
    await tonalAdapter.sync(ctx);
    expect(rawCount(ctx, 'workout_activity')).toBe(PAGE_SIZE + 7);
    expect(readCursor(ctx.db, 'tonal', 'workout_activity')).toEqual({ offset: PAGE_SIZE + 7, complete: true, reconciledAt: NOW.toISOString() });
  });

  test('a new workout arrives when a few old ones were deleted since the last sync', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    fake.deleteWorkouts(5);
    fake.addWorkout();
    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(rawCount(ctx, 'workout_activity')).toBe(PAGE_SIZE + 6);
    expect(fake.activityCalls().map((c) => c.headers['pg-offset'])).toEqual(['85']);
  });

  test('a new workout arrives when more old ones were deleted than the walk looks back', async () => {
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    fake.deleteWorkouts(30);
    fake.addWorkout();
    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(rawCount(ctx, 'workout_activity')).toBe(PAGE_SIZE + 6);
    // The tail no longer starts on a stored workout, so the list is read again from the start.
    expect(fake.activityCalls().map((c) => c.headers['pg-offset'])).toEqual(['85', '0']);
  });

  test('an interrupted first sync resumes from its checkpoint, without starting over or duplicating', async () => {
    // Connect's userinfo, then userinfo, profile and two pages of workouts before Tonal fails.
    const { ctx, fake } = await connected({ workouts: PAGE_SIZE * 3 + 7, failAfter: 5 });
    await expect(tonalAdapter.sync(ctx)).rejects.toThrow('Tonal: HTTP 500 (/v6/users/{userId}/workout-activities)');
    const cursor = readCursor<{ offset: number; complete: boolean }>(ctx.db, 'tonal', 'workout_activity');
    expect(cursor).toEqual({ offset: 200, complete: false });
    expect(rawCount(ctx, 'workout_activity')).toBe(200);

    fake.state.failAfter = undefined;
    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(fake.activityCalls()[0]?.headers['pg-offset']).toBe('180');

    const clean = await connected({ workouts: PAGE_SIZE * 3 + 7 });
    await tonalAdapter.sync(clean.ctx);
    expect(everything(ctx)).toEqual(everything(clean.ctx));
  });

  test('a rate limit fails the run with a resume message and keeps the checkpoint', async () => {
    const { ctx } = await connected({ workouts: PAGE_SIZE + 1, rateLimitAfter: 4 });
    await syncSource(ctx, 'tonal');
    expect(lastRun(ctx)).toEqual({ ok: 0, message: 'Tonal rate limit reached; the sync resumes where it stopped next time' });
    expect(readCursor(ctx.db, 'tonal', 'workout_activity')).toEqual({ offset: 100, complete: false });
  });

  test('movements Tonal does not offer are named, and the run still succeeds, its sets with no muscles', async () => {
    const { ctx } = await connected({ movements404: true });
    expect(await tonalAdapter.sync(ctx)).toEqual({ message: 'not offered: movements', error: null });
    expect(rawCount(ctx, 'strength_score_current')).toBe(1);
    expect(setsOf(ctx, 'act-0000').map(([, muscles]) => muscles)).toEqual([[], [], [], []]);
  });
});

describe('muscle readiness', () => {
  const readiness = (ctx: SourceContext) =>
    ctx.db.query("SELECT muscle, score, read_at FROM muscle_readiness WHERE source = 'tonal' ORDER BY muscle").all();
  const expected = Object.entries(FAKE_TONAL_READINESS)
    .map(([muscle, score]) => ({ muscle, score, read_at: NOW.toISOString() }))
    .sort((a, b) => a.muscle.localeCompare(b.muscle));

  test('a sync stores the reading as received, when it was fetched, and a row per muscle as Tonal named it', async () => {
    const { ctx } = await connected();
    await syncSource(ctx, 'tonal');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    expect(raw(ctx, 'muscle_readiness', FAKE_TONAL_USER_ID)).toEqual(FAKE_TONAL_READINESS);
    expect(
      ctx.db.query("SELECT fetched_at FROM raw_records WHERE source = 'tonal' AND kind = 'muscle_readiness'").get(),
    ).toEqual({ fetched_at: NOW.toISOString() });
    expect(readiness(ctx)).toEqual(expected);
  });

  test.each([403, 404])('a %i is named as not offered, and the run succeeds with no error on the status line', async (status) => {
    const { ctx } = await connected({ readinessStatus: status });
    await syncSource(ctx, 'tonal');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: 'not offered: muscle readiness' });
    expect(readiness(ctx)).toEqual([]);
    expect(sourceStatuses(ctx.db, {}).find((s) => s.id === 'tonal')?.lastError).toBeNull();
  });

  test("any other failure keeps the rest of the sync and shows on Tonal's status line", async () => {
    const { ctx } = await connected({ readinessStatus: 500 });
    await syncSource(ctx, 'tonal');
    expect(lastRun(ctx)).toEqual({ ok: 1, message: null });
    expect({
      workouts: count(ctx, "SELECT count(*) AS n FROM workout_summaries WHERE source = 'tonal'"),
      scores: count(ctx, "SELECT count(*) AS n FROM daily_scores WHERE source = 'tonal'"),
      muscleScores: count(ctx, "SELECT count(*) AS n FROM muscle_scores WHERE source = 'tonal'"),
      movements: count(ctx, "SELECT count(*) AS n FROM movements WHERE source = 'tonal'"),
      readiness: readiness(ctx).length,
    }).toEqual({ workouts: 3, scores: 2, muscleScores: 3, movements: 4, readiness: 0 });
    const tonal = sourceStatuses(ctx.db, {}).find((s) => s.id === 'tonal');
    expect(tonal?.lastError).toBe('muscle readiness: Tonal: HTTP 500 (/v6/users/{userId}/muscle-readiness/current)');
    expect(tonal?.lastSuccessfulSyncAt).toBe(NOW.toISOString());
  });

  test('the rows are rebuilt from the raw record, with its read time', async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    ctx.db.run('DELETE FROM muscle_readiness');
    rebuildFromRaw(ctx.db);
    expect(readiness(ctx)).toEqual(expected);
  });
});

describe('workouts deleted on Tonal', () => {
  /** A Tonal set up with a clock that can be moved forward. */
  async function clocked(opts: FakeTonalOptions) {
    const s = await connected(opts);
    let now = NOW;
    s.ctx.now = () => now;
    return { ...s, later: (hours: number) => void (now = new Date(now.getTime() + hours * 3_600_000)) };
  }
  const counted = (ctx: SourceContext) => {
    const w = countedWorkouts(ctx.db, ['tonal']);
    return (ctx.db.query(`SELECT count(*) AS n FROM ${w.sql} w`).get(...w.params) as { n: number }).n;
  };
  const shown = (ctx: SourceContext) =>
    workoutHistory(ctx.db, ['tonal'], NOW, { type: null, source: null, range: 'all', limit: 1000 }).workouts.map((w) => w.id);
  const offsets = (fake: ReturnType<typeof fakeTonal>) => fake.activityCalls().map((c) => c.headers['pg-offset']);

  test('a day after deleting 3 and adding 1 of 250, 248 count and the deleted ones are not shown, for 3 list requests', async () => {
    const { ctx, fake, later } = await clocked({ workouts: 250 });
    await tonalAdapter.sync(ctx);
    expect(counted(ctx)).toBe(250);
    const deleted = fake.deleteWorkouts(3);
    fake.addWorkout();
    later(21);
    fake.state.calls.length = 0;
    await tonalAdapter.sync(ctx);
    expect(offsets(fake)).toEqual(['0', '100', '200']);
    expect(counted(ctx)).toBe(248);
    expect(shown(ctx)).toHaveLength(248);
    for (const id of deleted) expect(shown(ctx)).not.toContain(`tonal:${id}`);
    // Nothing stored is deleted.
    expect(rawCount(ctx, 'workout_activity')).toBe(251);
  }, 30_000);

  test('one deleted from the middle is hidden, and shows and counts again, unchanged, once Tonal lists it again', async () => {
    const { ctx, fake, later } = await clocked({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    const summary = () => ctx.db.query("SELECT * FROM workout_summaries WHERE vendor_id = 'act-0050'").get();
    const before = summary();
    fake.deleteWorkout('act-0050');
    later(21);
    await tonalAdapter.sync(ctx);
    expect(counted(ctx)).toBe(PAGE_SIZE + 4);
    expect(shown(ctx)).not.toContain('tonal:act-0050');

    fake.relist('act-0050');
    later(21);
    await tonalAdapter.sync(ctx);
    expect(counted(ctx)).toBe(PAGE_SIZE + 5);
    expect(shown(ctx)).toContain('tonal:act-0050');
    expect(summary()).toEqual(before);
  });

  test('a workout that arrived late, where the tail never reaches, is stored by the daily read', async () => {
    const { ctx, fake, later } = await clocked({ workouts: PAGE_SIZE + 5 });
    await tonalAdapter.sync(ctx);
    const late = fake.insertWorkoutAt(10);
    later(21);
    await tonalAdapter.sync(ctx);
    expect(raw(ctx, 'workout_activity', late)).toMatchObject({ id: late });
    expect(counted(ctx)).toBe(PAGE_SIZE + 6);
  });
});

describe('tokens', () => {
  test('a token Tonal stops accepting is refreshed once; the refresh token it did not rotate is kept', async () => {
    const { ctx, fake } = await connected();
    fake.expireIdToken();
    expect(await tonalAdapter.sync(ctx)).toEqual({ message: null, error: null });
    expect(ctx.db.query('SELECT access_token, refresh_token FROM connections').get()).toEqual({
      access_token: 'tonal-id-2',
      refresh_token: 'tonal-refresh-1',
    });
  });

  test('when refresh fails, the status asks to reconnect and the connection stays', async () => {
    const { ctx, fake } = await connected({ refreshRejects: true });
    fake.expireIdToken();
    await syncSource(ctx, 'tonal');
    const message = 'Tonal no longer accepts the saved sign-in; reconnect Tonal in Settings';
    expect(lastRun(ctx)).toEqual({ ok: 0, message });
    expect(sourceStatuses(ctx.db, {}).find((s) => s.id === 'tonal')).toMatchObject({ connected: true, lastError: message });
  });
});

describe('common records', () => {
  test('each workout writes one strength summary with custom, program, exercises and volume in kg', async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    expect(ctx.db.query('SELECT * FROM workout_summaries ORDER BY vendor_id').all()).toEqual([
      expect.objectContaining({
        source: 'tonal',
        vendor_id: 'act-0000',
        started_at: '2026-06-14T17:00:00.000Z',
        ended_at: '2026-06-14T17:45:00.000Z',
        kind: 'Strength training',
        workout_type: 'strength',
        name: 'Full Body Strength',
        duration_s: 2700,
        custom: 0,
        program: 'Program',
        exercise_count: 3,
        volume_kg: expect.closeTo(5000 / 2.20462262, 6),
      }),
      expect.objectContaining({ vendor_id: 'act-0001', name: 'Upper Body Burn', custom: 0, program: 'On demand' }),
      expect.objectContaining({ vendor_id: 'act-0002', name: 'My Push Day', custom: 1, program: null }),
    ]);
  });

  test("each set is a common set record, its muscles the movement's muscle groups as Tonal named them", async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    // The fake's movements: Chest/Triceps, Back/Biceps/Serratus, Quads/Glutes. Serratus, a name the
    // app does not know, is kept as Tonal named it, so Settings can list it.
    expect(setsOf(ctx, 'act-0000')).toEqual([
      ['mv-bench', ['Chest', 'Triceps']],
      ['mv-bench', ['Chest', 'Triceps']],
      ['mv-row', ['Back', 'Biceps', 'Serratus']],
      ['mv-squat', ['Quads', 'Glutes']],
    ]);
    expect(count(ctx, 'SELECT count(*) AS n FROM workout_sets')).toBe(12);
  });

  test("every set is stored with its weight, Tonal's volume and one-rep max in kg and its duration, warm-ups too, and every movement with its groups and equipment", async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    const sets = ctx.db.query("SELECT * FROM strength_sets WHERE activity_id = 'act-0000' ORDER BY position").all();
    const kg = (lb: number | null) => (lb === null ? null : expect.closeTo(lb / 2.20462262, 6));
    // The first set is a warm-up and is stored like any other; the last has Tonal's 0 weight (no
    // value); the third has only `volume`. Volume is Tonal's, twice weight × reps here (two cables).
    expect(sets).toEqual(
      [
        ['mv-bench', 60, 1200, 80, 30],
        ['mv-bench', 65, 1300, 85, 35],
        ['mv-row', 70, 1400, 90, 40],
        ['mv-squat', null, 1500, 95, null],
      ].map(([movementId, weight, volume, oneRepMax, duration], position) => ({
        source: 'tonal',
        activity_id: 'act-0000',
        position,
        movement_id: movementId,
        started_at: '2026-06-14T17:00:00.000Z',
        weight_kg: kg(weight as number | null),
        volume_kg: kg(volume as number),
        reps: 10,
        one_rep_max_kg: expect.closeTo((oneRepMax as number) / 2.20462262, 6),
        duration_s: duration,
      })),
    );
    expect(count(ctx, 'SELECT count(*) AS n FROM strength_sets')).toBe(12);
    expect(ctx.db.query('SELECT * FROM movements ORDER BY vendor_id').all()).toEqual([
      { source: 'tonal', vendor_id: 'mv-bench', name: 'Bench Press', muscle_groups: '["Chest","Triceps"]', equipment: 'Handles, Bench' },
      { source: 'tonal', vendor_id: 'mv-pushup', name: 'Push Up', muscle_groups: '["Chest"]', equipment: null },
      { source: 'tonal', vendor_id: 'mv-row', name: 'Bent Over Row', muscle_groups: '["Back","Biceps","Serratus"]', equipment: 'Smart Bar' },
      { source: 'tonal', vendor_id: 'mv-squat', name: 'Goblet Squat', muscle_groups: '["Quads","Glutes"]', equipment: 'Machine' },
    ]);
  });

  test('a stored movement is corrected from its raw record by a sync that cannot sign in', async () => {
    const { ctx, fake } = await connected({ refreshRejects: true });
    fake.expireIdToken();
    const payload = { id: 'mv-curl', name: 'Biceps Curl', muscleGroups: ['Biceps'], onMachine: true, onMachineInfo: { accessory: 'Handles' } };
    upsertRaw(ctx.db, { source: 'tonal', kind: 'movement', vendorId: 'mv-curl', payload, fetchedAt: NOW });
    upsertMovement(ctx.db, { source: 'tonal', vendorId: 'mv-curl', name: 'Biceps Curl', muscleGroups: ['Biceps'], equipment: null });
    await syncSource(ctx, 'tonal');
    expect(lastRun(ctx).ok).toBe(0);
    expect(ctx.db.query("SELECT equipment FROM movements WHERE vendor_id = 'mv-curl'").get()).toEqual({ equipment: 'Handles' });
  });

  test('without the movements endpoint, sets are still stored and the list shows them unnamed', async () => {
    const { ctx } = await connected({ movements404: true });
    await tonalAdapter.sync(ctx);
    expect(movementList(ctx.db, ['tonal'], NOW).map((m) => [m.id, m.name, m.muscleGroups, m.basis])).toEqual([
      ['mv-bench', null, [], 'tonal-1rm'],
      ['mv-row', null, [], 'tonal-1rm'],
      ['mv-squat', null, [], 'tonal-1rm'],
    ]);
  });

  test("the strength score is each day's last entry", async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    expect(ctx.db.query("SELECT day, strength_score FROM daily_scores WHERE source = 'tonal' ORDER BY day").all()).toEqual([
      { day: '2026-05-01', strength_score: 470 },
      { day: '2026-06-14', strength_score: 487.4 },
    ]);
  });

  test("each region's score is its day's last entry too", async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    expect(
      ctx.db
        .query(
          "SELECT day, strength_score, strength_upper, strength_lower, strength_core FROM daily_scores WHERE source = 'tonal' ORDER BY day",
        )
        .all(),
    ).toEqual([
      { day: '2026-05-01', strength_score: 470, strength_upper: 495, strength_lower: 430, strength_core: 390 },
      { day: '2026-06-14', strength_score: 487.4, strength_upper: 512, strength_lower: 445, strength_core: 398 },
    ]);
  });

  test('current muscle scores are kept with their region; muscles outside upper, lower and core are not', async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    const muscles = () => ctx.db.query('SELECT source, muscle, region, score FROM muscle_scores ORDER BY muscle').all();
    expect(muscles()).toEqual([
      { source: 'tonal', muscle: 'Back', region: 'upper', score: 498.7 },
      { source: 'tonal', muscle: 'Chest', region: 'upper', score: 523.2 },
      { source: 'tonal', muscle: 'Quads', region: 'lower', score: 450.1 },
    ]);
  });

  test('Tonal workouts reach Workout History as strength and shade the heatmap, with no Tonal code there', async () => {
    const { ctx } = await connected();
    await tonalAdapter.sync(ctx);
    const history = workoutHistory(ctx.db, ['tonal'], NOW, { type: 'strength', source: null, range: 'all', limit: 20 });
    expect(history.workouts.map((w) => [w.name, w.workoutType, w.custom, w.program, w.exerciseCount])).toEqual([
      ['Full Body Strength', 'strength', false, 'Program', 3],
      ['Upper Body Burn', 'strength', false, 'On demand', 3],
      ['My Push Day', 'strength', true, null, 3],
    ]);
    const days = activity(ctx.db, ['tonal'], NOW)?.days ?? [];
    expect(days.find((d) => d.day === '2026-06-14')).toMatchObject({ minutes: 45 });
    expect(days.find((d) => d.day === '2026-06-14')?.level).not.toBe(0);
  });
});

describe('the activity reader', () => {
  test("a wrong-typed, absent or null value, and Tonal's 0 for weight, ROM, peak power, work and duration, read as no value, never 0", () => {
    const [s, measuredSet, wrongType, absent] = readTonalActivity({
      id: 'a1',
      beginTime: '2026-06-14T17:00:00Z',
      workoutSetActivity: [
        { movementId: 'mv-row', avgWeight: 0, repCount: '10', warmUp: 'yes', repsInReserve: null, rom: 0, maxConPower: 0, totalConcentricWork: 0, duration: 0 },
        { movementId: 'mv-row', warmUp: 0, repsInReserve: 1.5, prescribedReps: 10, rom: 40, maxConPower: 180, totalConcentricWork: 250, duration: 31 },
        { movementId: 'mv-row', duration: '31' },
        { movementId: 'mv-row' },
      ],
    }).sets;
    expect(s).toMatchObject({
      weightKg: null,
      volumeKg: null,
      reps: null,
      warmUp: null,
      targetReps: null,
      repsInReserve: null,
      rangeOfMotion: null,
      peakPower: null,
      work: null,
      durationS: null,
    });
    expect([measuredSet?.durationS, wrongType?.durationS, absent?.durationS]).toEqual([31, null, null]);
    expect(measuredSet).toMatchObject({ warmUp: false, repsInReserve: 1.5, targetReps: 10, rangeOfMotion: 40, peakPower: 180, work: 250 });
    // Tonal has no effort percent, and its mode and consistency fields are not read.
    for (const key of ['mode', 'effortPct', 'consistency']) expect(Object.keys(s ?? {})).not.toContain(key);
  });

  const sets = (...workoutSetActivity: Record<string, unknown>[]) =>
    readTonalActivity({ id: 'a1', beginTime: '2026-06-14T17:00:00Z', workoutSetActivity }).sets;

  test("a real-shaped set: weight is `avgWeight` (per cable), volume Tonal's own figure, never weight × reps, and a boolean warm-up", () => {
    const [s] = sets({ movementId: 'mv-bench', avgWeight: 50, repCount: 10, totalOnMachineVolume: 1000, volume: 3, warmUp: true });
    expect(s).toMatchObject({ weightKg: expect.closeTo(50 / LB, 6), reps: 10, volumeKg: expect.closeTo(1000 / LB, 6), warmUp: true });
  });

  test('volume falls back to `volume` only when the on-machine figure is absent; with neither, or 0, it is no value', () => {
    const [onlyVolume, neither, zero] = sets(
      { avgWeight: 50, repCount: 10, volume: 400 },
      { avgWeight: 50, repCount: 10 },
      { avgWeight: 50, repCount: 10, totalOnMachineVolume: 0 },
    );
    expect(onlyVolume?.volumeKg).toBeCloseTo(400 / LB, 6);
    expect(neither?.volumeKg).toBeNull();
    expect(zero?.volumeKg).toBeNull();
  });

  test('the warm-up flag reads true / false, and the 1 / 0 older notes recorded; anything else is no value', () => {
    expect(sets({ warmUp: true }, { warmUp: false }, { warmUp: 1 }, { warmUp: 0 }, { warmUp: 'yes' }, {}).map((s) => s.warmUp)).toEqual([
      true,
      false,
      true,
      false,
      null,
      null,
    ]);
  });

  test('every set field the reader reads is a key real Tonal sets carry', () => {
    const read = Object.values(SET_FIELDS).flat();
    expect(read.filter((name) => !(REAL_TONAL_SET_KEYS as readonly string[]).includes(name))).toEqual([]);
    // The guessed name the reader once read is not one of them.
    expect(REAL_TONAL_SET_KEYS as readonly string[]).not.toContain('weight');
  });

  test("the fake's sets use the real names and types: no `weight` key, a boolean `warmUp`", () => {
    const all = fakeTonal({ workouts: 3 }).state.activities.flatMap((a) => a.workoutSetActivity as Record<string, unknown>[]);
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(Object.keys(s)).not.toContain('weight');
      expect(typeof s.warmUp).toBe('boolean');
    }
  });
});

describe('workouts stored before the set fields were corrected', () => {
  test("are rebuilt at startup from their raw records, in a database from before the volume and duration columns, with no sign-in or sync", () => {
    const dir = tempDir();
    // A database as the earlier release left it: `strength_sets` with no `volume_kg` or `duration_s`, and a stale
    // row with no weight for a stored activity.
    const old = new Database(join(dir, 'app.db'), { create: true });
    old.run(`CREATE TABLE strength_sets (
      source TEXT NOT NULL, activity_id TEXT NOT NULL, position INTEGER NOT NULL, movement_id TEXT NOT NULL,
      started_at TEXT NOT NULL, weight_kg REAL, reps INTEGER, one_rep_max_kg REAL,
      PRIMARY KEY (source, activity_id, position))`);
    old.run(
      "INSERT INTO strength_sets VALUES ('tonal', 'act-old', 0, 'mv-bench', '2026-06-01T17:00:00.000Z', NULL, 10, 36.287)",
    );
    old.close();
    const db = openDb(dir);
    const payload = {
      id: 'act-old',
      workoutId: 'wk-1',
      beginTime: '2026-06-01T17:00:00.000Z',
      totalDuration: 2700,
      totalVolume: 1000,
      workoutSetActivity: [{ movementId: 'mv-bench', avgWeight: 50, repCount: 10, totalOnMachineVolume: 1000, oneRepMax: 80, duration: 31, warmUp: true }],
    };
    upsertRaw(db, { source: 'tonal', kind: 'workout_activity', vendorId: 'act-old', payload, fetchedAt: NOW });
    let fetched = false;
    const before = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetched = true;
      throw new Error('no fetch at startup');
    }) as unknown as typeof fetch;
    try {
      rebuildFromRaw(db, () => NOW);
    } finally {
      globalThis.fetch = before;
    }
    expect(fetched).toBe(false);
    expect(db.query('SELECT count(*) AS n FROM connections').get()).toEqual({ n: 0 });
    expect(db.query("SELECT movement_id, weight_kg, volume_kg, reps, one_rep_max_kg, duration_s FROM strength_sets WHERE activity_id = 'act-old'").all()).toEqual([
      {
        movement_id: 'mv-bench',
        weight_kg: expect.closeTo(50 / LB, 6),
        volume_kg: expect.closeTo(1000 / LB, 6),
        reps: 10,
        one_rep_max_kg: expect.closeTo(80 / LB, 6),
        duration_s: 31,
      },
    ]);
  });

  test('a set of the movement named Rest is stored with no duration, whatever Tonal sent', () => {
    const db = openDb(tempDir());
    const store = (kind: string, vendorId: string, payload: unknown) => upsertRaw(db, { source: 'tonal', kind, vendorId, payload, fetchedAt: NOW });
    store('movement', 'mv-pause', { id: 'mv-pause', name: 'Rest' });
    store('movement', 'mv-bench', { id: 'mv-bench', name: 'Bench Press', muscleGroups: ['Chest'] });
    store('workout_activity', 'a1', {
      id: 'a1',
      beginTime: '2026-06-01T17:00:00.000Z',
      workoutSetActivity: [{ movementId: 'mv-bench', duration: 31 }, { movementId: 'mv-pause', duration: 60 }],
    });
    rebuildFromRaw(db, () => NOW);
    expect(db.query('SELECT movement_id, duration_s FROM strength_sets ORDER BY position').all()).toEqual([
      { movement_id: 'mv-bench', duration_s: 31 },
      { movement_id: 'mv-pause', duration_s: null },
    ]);
  });
});

describe('the password', () => {
  test('is in no table, sync log, message or console output after connecting, syncing and failing', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(...args)),
    );
    try {
      const fake = fakeTonal();
      const db = openDb(tempDir());
      const ctx: SourceContext = { db, env: {}, fetch: fake.fetch, now: () => NOW, sleep: async () => {} };
      const app = createApp(ctx);
      const post = (password: string) =>
        app.request('/api/sources/tonal/connect', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: FAKE_TONAL_USERNAME, password }),
        });
      const bodies: string[] = [];

      const ok = await post(FAKE_TONAL_PASSWORD);
      expect(ok.status).toBe(200);
      bodies.push(await ok.text());
      await syncSource(ctx, 'tonal');
      expect(lastRun(ctx).ok).toBe(1);

      // A failed sign-in (the password used is the wrong one, which must not leak either)…
      const wrong = await post(`${FAKE_TONAL_PASSWORD}-typo`);
      expect(wrong.status).toBe(400);
      bodies.push(await wrong.text());
      // …and a failed sync.
      fake.state.errorsEverything = true;
      await syncSource(ctx, 'tonal');
      expect(lastRun(ctx).ok).toBe(0);
      bodies.push(await (await app.request('/api/sources')).text());

      const tables = db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((t) => t.name);
      expect(tables).toContain('sync_runs');
      const dump = JSON.stringify(tables.map((t) => db.query(`SELECT * FROM ${t}`).all()));
      for (const text of [dump, ...bodies, JSON.stringify(logged)]) expect(text).not.toContain(FAKE_TONAL_PASSWORD);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
