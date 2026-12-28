import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type WorkoutSummary,
  addDays,
  openDb,
  replaceMuscleReadiness,
  replaceWorkoutSets,
  upsertMovement,
  upsertWorkoutSummary,
} from '../db';
import { MUSCLES, type MuscleId, type MuscleShares } from '../muscles';
import { writeSettings } from '../settings';
import { SOURCES, type SourceContext, type SourceId } from '../sources';
import { tonalAdapter } from '../sources/tonal';
import { FAKE_TONAL_PASSWORD, FAKE_TONAL_USERNAME, fakeTonal } from '../sources/tonal.fake';
import { muscleLoads, workoutType } from '../workout-types';
import {
  AGE_MAX_HR,
  EFFORT_NORMAL,
  INTENSITY_FACTOR,
  LEVELS,
  MODERATE_MINUTES,
  MODERATE_POINTS,
  POINTS_PER_SET,
  READINESS_LEVELS,
  READINESS_MAX_AGE_MS,
  WINDOW_DAYS,
  ZONE_POINTS_PER_MIN,
  levelOf,
  readinessLevelOf,
} from './muscle-load';
import { type LoadInput, type LoadRow, type MuscleMap, maxHrOn, muscleLoad, muscleMap, muscleNames } from './muscles';
import { type MuscleReadinessView, muscleReadiness } from './readiness';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-muscles-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const TODAY = '2026-06-14';
const NOW = new Date(2026, 5, 14, 18);
/** Server-local noon `n` days before TODAY, as stored. */
const daysAgo = (n: number) => new Date(`${addDays(TODAY, -n)}T12:00:00`).toISOString();
const oneDecimal = (n: number) => Math.round(n * 10) / 10;
/** Today, `h` hours after server-local noon, as stored. */
const hoursAfterNoon = (h: number) => new Date(Date.parse(daysAgo(0)) + h * 3_600_000).toISOString();

let seq = 0;
/** A counted workout of one record; an effort given is its own source's. */
const row = (source: SourceId, n: number, extra: Partial<LoadRow> = {}): LoadRow => ({
  id: `${source}:${source}-${++seq}`,
  source,
  startedAt: daysAgo(n),
  durationS: 1800,
  kind: 'running',
  name: null,
  effort: null,
  effortSource: extra.effort === undefined || extra.effort === null ? null : source,
  hrSeries: null,
  intensity: null,
  muscleShares: null,
  ...extra,
});

const input = (extra: Partial<LoadInput>): LoadInput => ({
  workouts: [],
  sets: new Map(),
  effortHistory: {},
  maxHeartRate: null,
  today: TODAY,
  readiness: null,
  ...extra,
});

const muscle = (map: MuscleMap | null, id: MuscleId) => map?.muscles.find((m) => m.id === id);
/** Sets and level of every muscle with any load. */
const loaded = (map: MuscleMap) =>
  Object.fromEntries(map.muscles.filter((m) => m.sets > 0).map((m) => [m.id, [m.sets, m.level]]));
const RUN = muscleLoads('running').muscles;

describe('recorded sets', () => {
  // A Tonal set lands on each muscle its movement works; the counts sit on the level thresholds.
  const counts: [MuscleId, number][] = [
    ['chest', LEVELS.recovering],
    ['quads', LEVELS.recovering + 1],
    ['shoulders', LEVELS.fatigued],
    ['back', LEVELS.fatigued + 1],
  ];
  function tonal() {
    const workouts: LoadRow[] = [];
    const sets = new Map<string, MuscleId[][]>();
    // Spread over the window's days, one workout per day.
    for (let day = 0; day < WINDOW_DAYS; day++) {
      const w = row('tonal', day, { kind: 'Strength training' });
      workouts.push(w);
      sets.set(
        w.id,
        counts.flatMap(([m, n]) => Array.from({ length: Math.floor(n / WINDOW_DAYS) + (day < n % WINDOW_DAYS ? 1 : 0) }, () => [m])),
      );
    }
    // A day before the window: never counted.
    const old = row('tonal', WINDOW_DAYS, { kind: 'Strength training' });
    workouts.push(old);
    sets.set(old.id, [['chest'], ['chest'], ['quads', 'back'], ['calves']]);
    return { workouts, sets };
  }

  test('about 5 or fewer sets is fresh, 5 to 10 recovering, more than 10 fatigued; older sets do not count', () => {
    const map = muscleLoad(input(tonal()));
    expect(loaded(map)).toEqual({
      chest: [LEVELS.recovering, 'fresh'],
      quads: [LEVELS.recovering + 1, 'recovering'],
      shoulders: [LEVELS.fatigued, 'recovering'],
      back: [LEVELS.fatigued + 1, 'fatigued'],
    });
    expect(map.muscles.map((m) => m.id)).toEqual(MUSCLES.map((m) => m.id));
    expect(muscle(map, 'calves')).toMatchObject({ sets: 0, level: 'fresh', workouts: [] });
    for (const m of map.muscles.filter((x) => x.sets > 0)) {
      expect(m.workouts.every((w) => w.basis === 'recorded')).toBe(true);
    }
  });

  test('a workout with recorded sets is counted from them, never estimated as well', () => {
    const w = row('tonal', 0, { kind: 'Strength training', effort: 500, hrSeries: [[0, 180]] });
    const sets = new Map([[w.id, [['chest', 'triceps'], [], ['chest']] as MuscleId[][]]]);
    const map = muscleLoad(input({ workouts: [w], sets, maxHeartRate: { kind: 'max', bpm: 190 } }));
    expect(loaded(map)).toEqual({ chest: [2, 'fresh'], triceps: [1, 'fresh'] });
  });

  test('sets with no muscles (Tonal did not say) leave the workout to be estimated', () => {
    const w = row('tonal', 0, { kind: 'Strength training' });
    const map = muscleLoad(input({ workouts: [w], sets: new Map([[w.id, [[], []]]]) }));
    const share = MODERATE_POINTS / POINTS_PER_SET / muscleLoads('Strength training').muscles.length;
    expect(muscle(map, 'chest')?.workouts[0]).toMatchObject({ basis: 'duration', sets: oneDecimal(share) });
  });
});

describe('an estimated workout', () => {
  /** The run's set-equivalents, spread in equal shares over the muscles running loads, and nothing else. */
  const onRunMuscles = (map: MuscleMap, total: number) => {
    const expected = Object.fromEntries(RUN.map((m) => [m, oneDecimal(total / RUN.length)]));
    expect(Object.fromEntries(map.muscles.filter((m) => m.sets > 0).map((m) => [m.id, m.sets]))).toEqual(expected);
  };

  test('from its ranked effort, against the median of its source over the days before', () => {
    const efforts = [100, 100, 200, 200, 200];
    const history = efforts.map((effort, i) => ({ startedAt: daysAgo(10 + i), effort }));
    const run = row('peloton', 1, { effort: 300, hrSeries: [[0, 180]] });
    const map = muscleLoad(input({ workouts: [run], effortHistory: { peloton: history }, maxHeartRate: { kind: 'max', bpm: 190 } }));
    const total = ((300 / 200) * MODERATE_POINTS) / POINTS_PER_SET;
    onRunMuscles(map, total);
    const sets = oneDecimal(total / RUN.length);
    expect(muscle(map, 'quads')?.workouts).toEqual([
      { id: run.id, source: 'peloton', sourceLabel: 'Peloton', name: 'Running', startedAt: run.startedAt, sets, basis: 'effort' },
    ]);
  });

  test('without enough history for its source, effort is not used', () => {
    const history = Array.from({ length: EFFORT_NORMAL.minWorkouts - 1 }, (_, i) => ({ startedAt: daysAgo(10 + i), effort: 200 }));
    const map = muscleLoad(input({ workouts: [row('peloton', 1, { effort: 300 })], effortHistory: { peloton: history } }));
    expect(muscle(map, 'quads')?.workouts[0]?.basis).toBe('duration');
  });

  // Three samples over 30 minutes: 10 minutes each at 55%, 75% and 95% of 200 bpm, zones 1, 3 and 5
  // as HR_ZONES is drafted.
  const series: [number, number][] = [
    [0, 110],
    [600, 150],
    [1200, 190],
  ];
  const zoneSets = (10 * (ZONE_POINTS_PER_MIN[0] + ZONE_POINTS_PER_MIN[2] + ZONE_POINTS_PER_MIN[4])) / POINTS_PER_SET;

  test('from time in heart-rate zones, with a max heart rate set', () => {
    const map = muscleLoad(input({ workouts: [row('oura', 0, { hrSeries: series })], maxHeartRate: { kind: 'max', bpm: 200 } }));
    onRunMuscles(map, zoneSets);
    expect(muscle(map, 'calves')?.workouts[0]?.basis).toBe('heartRate');
  });

  test('from time in heart-rate zones, with a birthday set', () => {
    const birthday = `${2026 - (AGE_MAX_HR - 200)}-06-14`;
    const map = muscleLoad(input({ workouts: [row('oura', 0, { hrSeries: series })], maxHeartRate: { kind: 'birthday', date: birthday } }));
    onRunMuscles(map, zoneSets);
    expect(muscle(map, 'calves')?.workouts[0]?.basis).toBe('heartRate');
  });

  test('from duration when there is neither effort nor heart rate with a max heart rate: 30 minutes moderate as before', () => {
    expect(MODERATE_MINUTES * 60).toBe(1800);
    // No heart rate at all; and heart rate with no max heart rate or birthday to set its zones.
    for (const hrSeries of [null, series]) {
      for (const intensity of ['moderate', null] as const) {
        const map = muscleLoad(input({ workouts: [row('oura', 0, { hrSeries, intensity })] }));
        onRunMuscles(map, MODERATE_POINTS / POINTS_PER_SET);
        expect(muscle(map, 'quads')?.workouts[0]?.basis).toBe('duration');
      }
    }
  });

  test('from duration, scaled by minutes and by intensity; no duration counts as MODERATE_MINUTES', () => {
    const cases = [
      { durationS: 3600, intensity: 'hard', minutes: 60 },
      { durationS: 1200, intensity: 'easy', minutes: 20 },
      { durationS: null, intensity: 'hard', minutes: MODERATE_MINUTES },
    ] as const;
    for (const { durationS, intensity, minutes } of cases) {
      const map = muscleLoad(input({ workouts: [row('oura', 0, { durationS, intensity })] }));
      onRunMuscles(map, (MODERATE_POINTS * (minutes / MODERATE_MINUTES) * INTENSITY_FACTOR[intensity]) / POINTS_PER_SET);
    }
  });

  test('a strength workout loads the muscles its title names; only a title with no clue loads every muscle', () => {
    const sets = MODERATE_POINTS / POINTS_PER_SET;
    const upper = muscleLoads('Strength training', 'Upper Body').muscles;
    const map = muscleLoad(input({ workouts: [row('tonal', 0, { kind: 'Strength training', name: 'Upper Body' })] }));
    expect(Object.keys(loaded(map))).toEqual([...upper]);
    expect(muscle(map, 'chest')?.sets).toBe(oneDecimal(sets / upper.length));
    const vague = muscleLoad(input({ workouts: [row('tonal', 0, { kind: 'Strength training', name: 'Power Hour' })] }));
    expect(Object.keys(loaded(vague))).toEqual(MUSCLES.map((m) => m.id));
  });

  test('a workout with recorded sets ignores its title', () => {
    const w = row('tonal', 0, { kind: 'Strength training', name: 'Upper Body' });
    const map = muscleLoad(input({ workouts: [w], sets: new Map([[w.id, [['quads']] as MuscleId[][]]]) }));
    expect(loaded(map)).toEqual({ quads: [1, 'fresh'] });
  });

  test('an activity that loads no muscles adds nothing', () => {
    const map = muscleLoad(input({ workouts: [row('oura', 0, { kind: 'yoga' })] }));
    expect(loaded(map)).toEqual({});
  });
});

describe('reported muscle shares', () => {
  const sets = MODERATE_POINTS / POINTS_PER_SET;
  const sharesOnly = (map: MuscleMap) => Object.fromEntries(map.muscles.filter((m) => m.sets > 0).map((m) => [m.id, m.sets]));

  test("a strength workout's reported shares split its estimate in proportion, ahead of its title", () => {
    const w = row('peloton', 0, { kind: 'strength', name: '20 min Upper Body Strength', muscleShares: { glutes: 0.4, quads: 0.6 } });
    const map = muscleLoad(input({ workouts: [w] }));
    expect(sharesOnly(map)).toEqual({ glutes: oneDecimal(sets * 0.4), quads: oneDecimal(sets * 0.6) });
    expect(muscle(map, 'glutes')?.workouts[0]).toMatchObject({ basis: 'duration', sets: oneDecimal(sets * 0.4) });
  });

  test('recorded sets still win over reported shares', () => {
    const w = row('tonal', 0, { kind: 'Strength training', muscleShares: { glutes: 1 } });
    const map = muscleLoad(input({ workouts: [w], sets: new Map([[w.id, [['chest'], ['chest']] as MuscleId[][]]]) }));
    expect(loaded(map)).toEqual({ chest: [2, 'fresh'] });
    expect(muscle(map, 'chest')?.workouts[0]?.basis).toBe('recorded');
  });

  test('an activity that loads no muscles adds nothing, even with reported shares', () => {
    const map = muscleLoad(input({ workouts: [row('peloton', 0, { kind: 'yoga', muscleShares: { abs: 1 } })] }));
    expect(loaded(map)).toEqual({});
  });
});

test('max heart rate is as set, or 220 minus whole years of age on the day', () => {
  expect(maxHrOn(null, TODAY)).toBeNull();
  expect(maxHrOn({ kind: 'max', bpm: 187 }, TODAY)).toBe(187);
  expect(maxHrOn({ kind: 'birthday', date: '1986-06-14' }, TODAY)).toBe(AGE_MAX_HR - 40);
  expect(maxHrOn({ kind: 'birthday', date: '1986-06-15' }, TODAY)).toBe(AGE_MAX_HR - 39);
});

test("choosing a muscle lists the workouts that loaded it, newest first, each with its own sets", () => {
  const lift = row('tonal', 2, { kind: 'Strength training', name: 'Leg Day' });
  const run = row('oura', 0, { name: 'Evening run' });
  const ride = row('oura', 1, { kind: 'cycling', name: 'Ride' });
  const sets = new Map([[lift.id, [['quads'], ['quads', 'glutes'], ['chest']] as MuscleId[][]]]);
  const map = muscleLoad(input({ workouts: [lift, run, ride], sets }));
  const moderate = MODERATE_POINTS / POINTS_PER_SET;
  const runShare = moderate / muscleLoads('running').muscles.length;
  const rideShare = moderate / muscleLoads('cycling').muscles.length;
  expect(muscle(map, 'quads')?.workouts.map((w) => [w.name, w.sets, w.basis])).toEqual([
    ['Evening run', oneDecimal(runShare), 'duration'],
    ['Ride', oneDecimal(rideShare), 'duration'],
    ['Leg Day', 2, 'recorded'],
  ]);
  expect(muscle(map, 'quads')?.sets).toBe(oneDecimal(2 + runShare + rideShare));
  expect(muscle(map, 'hamstrings')?.workouts.map((w) => w.name)).toEqual(['Evening run']);
  expect(muscle(map, 'chest')?.workouts.map((w) => w.name)).toEqual(['Leg Day']);
});

describe("the readiness source's reading", () => {
  const READ_AT = hoursAfterNoon(-1);
  /** A reading as muscleReadiness gives it: each score's level through the shared cutoffs. */
  const view = (scores: Partial<Record<MuscleId, number>>, stale = false): MuscleReadinessView => ({
    readAt: READ_AT,
    stale,
    muscles: MUSCLES.map(({ id, label }) => {
      const score = scores[id] ?? null;
      return { id, label, score, level: score === null ? null : readinessLevelOf(score) };
    }),
    notCounted: [],
  });
  // Chest is fatigued by its sets; the reading calls it fresh. Quads have a few sets.
  const lift = row('tonal', 0, { kind: 'Strength training' });
  const sets = new Map([[lift.id, [...Array.from({ length: LEVELS.fatigued + 1 }, () => ['chest']), ['quads']] as MuscleId[][]]]);
  const loadWith = (readiness: LoadInput['readiness']) => muscleLoad(input({ workouts: [lift], sets, readiness }));
  /** A score per muscle on every side of the cutoffs, chest recovered. */
  const SCORES = Object.fromEntries(
    MUSCLES.map(({ id }, i) => [id, id === 'chest' ? 100 : [READINESS_LEVELS.fresh, READINESS_LEVELS.recovering, READINESS_LEVELS.recovering - 1][i % 3]]),
  ) as Record<MuscleId, number>;
  const notConnected = loadWith(null);
  /** What each muscle lists, which no reading changes. */
  const listed = (map: MuscleMap) => map.muscles.map((m) => [m.id, m.sets, m.workouts]);
  const allEstimate = (map: MuscleMap) => {
    for (const m of map.muscles) expect([m.level, m.levelFrom, m.score]).toEqual([levelOf(m.sets), 'estimate', null]);
  };

  test('not connected: every level is the estimate and there is no reading', () => {
    expect(muscle(notConnected, 'chest')?.level).toBe('fatigued');
    allEstimate(notConnected);
    expect(notConnected.reading).toBeNull();
  });

  test('a fresh reading of every muscle gives every level as read, never blended with the sets', () => {
    const map = loadWith({ view: view(SCORES) });
    for (const m of map.muscles) {
      expect([m.level, m.levelFrom, m.score]).toEqual([readinessLevelOf(SCORES[m.id]), 'reading', SCORES[m.id]]);
    }
    expect(muscle(map, 'chest')?.level).toBe('fresh');
    expect(new Set(map.muscles.map((m) => m.level))).toEqual(new Set(['fresh', 'recovering', 'fatigued']));
    expect(map.reading).toEqual({ sourceLabel: 'Tonal', state: 'used', readAt: READ_AT, levels: 'reading' });
    expect(listed(map)).toEqual(listed(notConnected));
  });

  test('a muscle the reading has no score for falls back to the estimate, and the map is mixed', () => {
    const { chest: _, quads: __, ...rest } = SCORES;
    const map = loadWith({ view: view(rest) });
    for (const id of ['chest', 'quads'] as const) {
      expect(muscle(map, id)).toMatchObject({ level: muscle(notConnected, id)?.level, levelFrom: 'estimate', score: null });
    }
    expect(muscle(map, 'chest')?.level).toBe('fatigued');
    for (const m of map.muscles.filter((x) => x.id !== 'chest' && x.id !== 'quads')) expect(m.levelFrom).toBe('reading');
    expect(map.reading).toMatchObject({ state: 'used', levels: 'mixed' });
    expect(listed(map)).toEqual(listed(notConnected));
  });

  test('no reading stored (refused or failed): every level is the estimate, and the reading says none', () => {
    const map = loadWith({ view: null });
    allEstimate(map);
    expect(map.reading).toEqual({ sourceLabel: 'Tonal', state: 'none', readAt: null, levels: 'estimate' });
    expect(listed(map)).toEqual(listed(notConnected));
  });

  test('a stale reading is not used: every level is the estimate, and the reading says stale', () => {
    const map = loadWith({ view: view(SCORES, true) });
    allEstimate(map);
    expect(map.reading).toEqual({ sourceLabel: 'Tonal', state: 'stale', readAt: READ_AT, levels: 'estimate' });
    expect(listed(map)).toEqual(listed(notConnected));
  });
});

describe('muscleMap', () => {
  const connect = (db: Database, ...sources: SourceId[]) => {
    for (const s of sources) db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(s, NOW.toISOString());
  };
  const store = (db: Database, source: SourceId, n: number, extra: Partial<WorkoutSummary> = {}) => {
    const kind = extra.kind ?? 'running';
    const startedAt = extra.startedAt ?? daysAgo(n);
    const summary: WorkoutSummary = {
      source,
      vendorId: `${source}-${++seq}`,
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 1800_000).toISOString(),
      kind,
      workoutType: workoutType(kind),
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
      ...extra,
    };
    upsertWorkoutSummary(db, summary);
    return summary;
  };

  test('absent with nothing connected, with only Withings, and with only workouts that load no muscles', () => {
    const db = tempDb();
    expect(muscleMap(db, [], NOW)).toBeNull();
    connect(db, 'withings');
    expect(muscleMap(db, ['withings'], NOW)).toBeNull();
    store(db, 'oura', 0, { kind: 'yoga' });
    expect(muscleMap(db, ['withings', 'oura'], NOW)).toBeNull();
  });

  test('an old workout with muscles and nothing recent gives an all-fresh map, not an absent one', () => {
    const db = tempDb();
    store(db, 'oura', 60);
    const map = muscleMap(db, ['oura'], NOW);
    expect(map?.muscles.every((m) => m.sets === 0 && m.level === 'fresh')).toBe(true);
  });

  test("Tonal's synced sets land on their movements' muscles", async () => {
    const fake = fakeTonal();
    const syncNow = new Date('2026-06-15T12:00:00Z');
    const ctx: SourceContext = { db: tempDb(), env: {}, fetch: fake.fetch, now: () => syncNow, sleep: async () => {} };
    await tonalAdapter.connect.connectWithCredentials(ctx, { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD });
    await tonalAdapter.sync(ctx);
    // Three daily workouts, each two bench sets (chest, triceps), a row (back, biceps, and Serratus,
    // which the app does not know: listed in Settings, not counted) and a squat (quads, glutes).
    const map = muscleMap(ctx.db, ['tonal'], syncNow) as MuscleMap;
    expect(Object.fromEntries(map.muscles.filter((m) => m.sets > 0).map((m) => [m.id, m.sets]))).toEqual({
      chest: 6,
      triceps: 6,
      back: 3,
      biceps: 3,
      quads: 3,
      glutes: 3,
    });
    // The sync stored Tonal's readiness too: each muscle it scored takes its level from it.
    const view = muscleReadiness(ctx.db, syncNow);
    expect(map.reading).toMatchObject({ state: 'used', readAt: view?.readAt });
    for (const r of view?.muscles ?? []) {
      if (r.level !== null) expect(muscle(map, r.id)).toMatchObject({ level: r.level, levelFrom: 'reading', score: r.score });
    }
    expect(muscle(map, 'chest')?.workouts.map((w) => [w.name, w.sets, w.basis])).toEqual([
      ['Full Body Strength', 2, 'recorded'],
      ['Upper Body Burn', 2, 'recorded'],
      ['My Push Day', 2, 'recorded'],
    ]);
    expect(muscleNames(ctx.db, ['tonal']).find((n) => n.key === 'serratus')).toEqual({
      key: 'serratus',
      label: 'Serratus',
      sourceLabels: ['Tonal'],
    });
  });

  test("a stored workout's reported shares are read back and split its estimate", () => {
    const db = tempDb();
    store(db, 'peloton', 0, { kind: 'strength', name: 'Full Body Strength', muscleShares: { glutes: 0.25, abs: 0.75 } });
    const map = muscleMap(db, ['peloton'], NOW) as MuscleMap;
    const sets = MODERATE_POINTS / POINTS_PER_SET;
    expect(loaded(map)).toEqual({ abs: [oneDecimal(sets * 0.75), 'fresh'], glutes: [oneDecimal(sets * 0.25), 'fresh'] });
  });

  test('shares stored under an old name read as glutes and unknown names drop out, without a re-sync', () => {
    const db = tempDb();
    // As stored before the twelve muscles: adductors was a muscle of its own.
    const legacy = { adductors: 0.25, glutes: 0.25, abs: 0.5, hip_flexors: 0 } as MuscleShares;
    store(db, 'peloton', 0, { kind: 'strength', name: 'Full Body Strength', muscleShares: legacy });
    const map = muscleMap(db, ['peloton'], NOW) as MuscleMap;
    const sets = MODERATE_POINTS / POINTS_PER_SET;
    expect(loaded(map)).toEqual({ abs: [oneDecimal(sets * 0.5), 'fresh'], glutes: [oneDecimal(sets * 0.5), 'fresh'] });
  });

  test('a max heart rate set in Settings estimates stored heart rate at once, without a re-sync', () => {
    const db = tempDb();
    store(db, 'oura', 0, { hrSeries: [[0, 190]] });
    expect(muscle(muscleMap(db, ['oura'], NOW), 'quads')?.workouts[0]?.basis).toBe('duration');
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    expect(muscle(muscleMap(db, ['oura'], NOW), 'quads')?.workouts[0]?.basis).toBe('heartRate');
  });

  test("an unticked kind leaves a muscle's sets and its list, recorded sets too; ticking brings it back", () => {
    const db = tempDb();
    // A different hour from the lift, so it is a session of its own.
    store(db, 'oura', 0, { kind: 'Walking', startedAt: hoursAfterNoon(2) });
    const lift = store(db, 'tonal', 0, { kind: 'Strength training' });
    replaceWorkoutSets(db, 'tonal', lift.vendorId, [{ movementId: 'mv', muscles: ['quads'] }]);
    const quads = () => {
      const m = muscle(muscleMap(db, ['oura', 'tonal'], NOW), 'quads');
      return [m?.sets, m?.workouts.map((w) => w.source)];
    };
    const before = quads();
    expect(before[1]).toEqual(['oura', 'tonal']);
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(quads()).toEqual([1, ['tonal']]);
    writeSettings(db, { excludedKinds: ['walking', 'strengthtraining'] });
    expect(quads()).toEqual([0, []]);
    writeSettings(db, { excludedKinds: [] });
    expect(quads()).toEqual(before);
  });

  test('a Tonal and an Oura strength session merge and count once, led by Tonal; unticked, neither counts', () => {
    const db = tempDb();
    store(db, 'oura', 0, { kind: 'Strength training' });
    const lift = store(db, 'tonal', 0, { kind: 'Strength training' });
    replaceWorkoutSets(db, 'tonal', lift.vendorId, [{ movementId: 'mv', muscles: ['quads'] }]);
    const sources = () => [...new Set(muscleMap(db, ['oura', 'tonal'], NOW)?.muscles.flatMap((m) => m.workouts.map((w) => w.source)))];
    expect(sources()).toEqual(['tonal']);
    writeSettings(db, { excludedKinds: ['strengthtraining'] });
    expect(sources()).toEqual([]);
    store(db, 'oura', 0, { kind: 'Running', startedAt: hoursAfterNoon(2) });
    // A run later that day is a session of its own, and it counts.
    expect(sources()).toEqual(['oura']);
  });

  describe('each session once, by the merged workouts', () => {
    /** Workout ids on the map, sorted. */
    const ids = (db: Database, connected: SourceId[]) =>
      [...new Set(muscleMap(db, connected, NOW)?.muscles.flatMap((m) => m.workouts.map((w) => w.id)))].sort();
    /** 30 minutes from `min` minutes after noon today. */
    const at = (min: number) => {
      const start = Date.parse(daysAgo(0)) + min * 60_000;
      return { startedAt: new Date(start).toISOString(), endedAt: new Date(start + 1800_000).toISOString() };
    };

    test("a Peloton run and the Oura run recorded during it are one workout, Peloton's", () => {
      const db = tempDb();
      const oura = store(db, 'oura', 0, at(0));
      store(db, 'peloton', 0, at(2));
      expect(ids(db, ['oura', 'peloton'])).toEqual([`oura:${oura.vendorId}`]);
      const sources = muscleMap(db, ['oura', 'peloton'], NOW)?.muscles.flatMap((m) => m.workouts.map((w) => w.source));
      expect(new Set(sources)).toEqual(new Set(['peloton']));
    });

    test('Oura yardwork during a Peloton run is a different activity, and back-to-back workouts are two', () => {
      const db = tempDb();
      // Started first, the yardwork would give a merged workout its id.
      store(db, 'oura', 0, { ...at(-5), kind: 'yardwork', workoutType: 'other' });
      const run = store(db, 'peloton', 0, at(0));
      const after = store(db, 'oura', 0, at(30));
      expect(ids(db, ['oura', 'peloton'])).toEqual([`oura:${after.vendorId}`, `peloton:${run.vendorId}`]);
    });

    test("a merged workout's effort is the ranked member's, against that source's own usual effort", () => {
      const db = tempDb();
      // Oura's usual effort is 100; Peloton has no history of its own.
      for (let i = 0; i < EFFORT_NORMAL.minWorkouts; i++) store(db, 'oura', 10 + i, { effort: 100 });
      store(db, 'oura', 0, { ...at(0), effort: 200 });
      store(db, 'peloton', 0, { ...at(1), effort: 50 });
      const quads = muscle(muscleMap(db, ['oura', 'peloton'], NOW), 'quads')?.workouts;
      expect(quads?.map((w) => [w.source, w.basis, w.sets])).toEqual([
        ['peloton', 'effort', oneDecimal(((200 / 100) * MODERATE_POINTS) / POINTS_PER_SET / RUN.length)],
      ]);
    });
  });

  test("a source's usual effort leaves out records shorter than the minimum length", () => {
    const db = tempDb();
    for (let i = 0; i < EFFORT_NORMAL.minWorkouts; i++) store(db, 'oura', 10 + i, { effort: 100 });
    const run = store(db, 'oura', 0, { effort: 200 });
    const sets = () => muscle(muscleMap(db, ['oura'], NOW), 'quads')?.workouts.find((w) => w.id === `oura:${run.vendorId}`)?.sets;
    const usual = sets();
    // Backed-out starts with a tiny effort, which would pull the usual effort down.
    for (let i = 0; i < EFFORT_NORMAL.minWorkouts * 2; i++) {
      const startedAt = new Date(Date.parse(daysAgo(10 + i)) + 3_600_000).toISOString();
      store(db, 'oura', 10 + i, { startedAt, endedAt: new Date(Date.parse(startedAt) + 50_000).toISOString(), effort: 1 });
    }
    expect(sets()).toBe(usual);
  });

  test('sets stored with the old ids (lats, traps, lowerBack) count once each on the one Back muscle', () => {
    const db = tempDb();
    const lift = store(db, 'tonal', 0, { kind: 'Strength training' });
    db.query('INSERT INTO workout_sets (source, vendor_id, idx, movement_id, muscles) VALUES (?, ?, ?, ?, ?)').run(
      'tonal', lift.vendorId, 0, 'mv-row', '["lats","traps"]',
    );
    db.query('INSERT INTO workout_sets (source, vendor_id, idx, movement_id, muscles) VALUES (?, ?, ?, ?, ?)').run(
      'tonal', lift.vendorId, 1, 'mv-dead', '["lowerBack"]',
    );
    const map = muscleMap(db, ['tonal'], NOW) as MuscleMap;
    expect(loaded(map)).toEqual({ back: [2, 'fresh'] });
    expect(map.muscles.map((m) => m.id)).not.toContain('lats');
  });

  describe("the owner's muscle names, on stored history with no re-sync", () => {
    const sets = MODERATE_POINTS / POINTS_PER_SET;
    /** A Tonal set naming an unknown muscle and a Peloton class half on it, half on chest. */
    const storeSerratus = (db: Database) => {
      const lift = store(db, 'tonal', 0, { kind: 'Strength training', startedAt: hoursAfterNoon(-3) });
      replaceWorkoutSets(db, 'tonal', lift.vendorId, [{ movementId: 'mv-press', muscles: ['Serratus'] }]);
      store(db, 'peloton', 0, { kind: 'strength', name: 'Full Body Strength', muscleShares: { serratus: 50, chest: 50 } });
    };

    test('a name the app does not know is listed with every source that reported it, and counts on no muscle', () => {
      const db = tempDb();
      storeSerratus(db);
      upsertMovement(db, { source: 'tonal', vendorId: 'mv-curl', name: 'Curl', muscleGroups: ['Biceps', 'Forearm'], equipment: null });
      expect(muscleNames(db, ['tonal', 'peloton'])).toEqual([
        { key: 'biceps', label: 'Biceps', sourceLabels: ['Tonal'] },
        { key: 'chest', label: 'chest', sourceLabels: ['Peloton'] },
        { key: 'forearm', label: 'Forearm', sourceLabels: ['Tonal'] },
        { key: 'serratus', label: 'Serratus', sourceLabels: ['Tonal', 'Peloton'] },
      ]);
      expect(muscleNames(db, ['peloton']).map((n) => n.key)).toEqual(['chest', 'serratus']);
      expect(muscleNames(db, [])).toEqual([]);
      // The Tonal set counts nowhere and falls back to its activity's muscles; the class is all chest.
      const map = muscleMap(db, ['tonal', 'peloton'], NOW) as MuscleMap;
      expect(muscle(map, 'chest')?.workouts.find((w) => w.source === 'peloton')?.sets).toBe(oneDecimal(sets));
      expect(muscle(map, 'chest')?.workouts.find((w) => w.source === 'tonal')?.basis).not.toBe('recorded');
    });

    test('mapping an unknown name counts it on that muscle, sets and shares alike', () => {
      const db = tempDb();
      storeSerratus(db);
      writeSettings(db, { muscleNames: { serratus: 'shoulders' } });
      const map = muscleMap(db, ['tonal', 'peloton'], NOW) as MuscleMap;
      expect(loaded(map)).toEqual({
        shoulders: [oneDecimal(1 + sets / 2), 'fresh'],
        chest: [oneDecimal(sets / 2), 'fresh'],
      });
      expect(muscle(map, 'shoulders')?.workouts.map((w) => [w.source, w.basis])).toEqual([
        ['peloton', 'duration'],
        ['tonal', 'recorded'],
      ]);
    });

    test('remapping a known name moves its sets; ignoring it counts it nowhere', () => {
      const db = tempDb();
      const lift = store(db, 'tonal', 0, { kind: 'Strength training' });
      replaceWorkoutSets(db, 'tonal', lift.vendorId, [
        { movementId: 'mv-bench', muscles: ['Chest', 'Triceps'] },
        { movementId: 'mv-bench', muscles: ['Chest', 'Triceps'] },
      ]);
      expect(loaded(muscleMap(db, ['tonal'], NOW) as MuscleMap)).toEqual({ chest: [2, 'fresh'], triceps: [2, 'fresh'] });
      writeSettings(db, { muscleNames: { chest: 'shoulders' } });
      expect(loaded(muscleMap(db, ['tonal'], NOW) as MuscleMap)).toEqual({ shoulders: [2, 'fresh'], triceps: [2, 'fresh'] });
      writeSettings(db, { muscleNames: { chest: 'ignore' } });
      expect(loaded(muscleMap(db, ['tonal'], NOW) as MuscleMap)).toEqual({ triceps: [2, 'fresh'] });
    });
  });

  describe("Tonal's stored readiness", () => {
    const READ_AT = new Date(NOW.getTime() - 3_600_000).toISOString();
    const withLift = () => {
      const db = tempDb();
      const lift = store(db, 'tonal', 0, { kind: 'Strength training' });
      replaceWorkoutSets(db, 'tonal', lift.vendorId, Array.from({ length: LEVELS.fatigued + 1 }, () => ({ movementId: 'mv', muscles: ['chest'] })));
      return db;
    };

    test('with Tonal connected, a reading from an hour ago gives the levels it scores', () => {
      const db = withLift();
      replaceMuscleReadiness(db, 'tonal', [{ muscle: 'Chest', score: 100 }], READ_AT);
      const map = muscleMap(db, ['tonal'], NOW) as MuscleMap;
      expect(muscle(map, 'chest')).toMatchObject({ level: 'fresh', levelFrom: 'reading', score: 100, sets: LEVELS.fatigued + 1 });
      expect(muscle(map, 'quads')).toMatchObject({ levelFrom: 'estimate', score: null });
      expect(map.reading).toEqual({ sourceLabel: 'Tonal', state: 'used', readAt: READ_AT, levels: 'mixed' });
    });

    test('the same reading past the staleness limit is not used', () => {
      const db = withLift();
      replaceMuscleReadiness(db, 'tonal', [{ muscle: 'Chest', score: 100 }], READ_AT);
      const later = new Date(Date.parse(READ_AT) + READINESS_MAX_AGE_MS + 1);
      const map = muscleMap(db, ['tonal'], later) as MuscleMap;
      expect(muscle(map, 'chest')).toMatchObject({ levelFrom: 'estimate', score: null });
      expect(map.reading).toMatchObject({ state: 'stale', levels: 'estimate' });
    });

    test('with Tonal connected and nothing stored, the reading says none', () => {
      const map = muscleMap(withLift(), ['tonal'], NOW) as MuscleMap;
      expect(muscle(map, 'chest')).toMatchObject({ level: 'fatigued', levelFrom: 'estimate' });
      expect(map.reading).toMatchObject({ state: 'none', readAt: null, levels: 'estimate' });
    });

    test('without Tonal connected, a stored reading is not read', () => {
      const db = withLift();
      store(db, 'oura', 0, { startedAt: hoursAfterNoon(2) });
      replaceMuscleReadiness(db, 'tonal', [{ muscle: 'Quadriceps', score: 0 }], READ_AT);
      const map = muscleMap(db, ['oura'], NOW) as MuscleMap;
      expect(map.reading).toBeNull();
      expect(map.muscles.every((m) => m.levelFrom === 'estimate')).toBe(true);
    });
  });

  test('every combination of sources, none included: shows only connected sources and is absent without a training source', () => {
    const ids = SOURCES.map((s) => s.id);
    const db = tempDb();
    // Every source but Withings has a workout today, each at its own hour; Tonal's with recorded sets.
    for (const [i, source] of ids.filter((s) => s !== 'withings').entries()) {
      const at = { startedAt: hoursAfterNoon(-2 * i) };
      const w = store(db, source, 0, source === 'tonal' ? { kind: 'Strength training', ...at } : at);
      if (source === 'tonal') replaceWorkoutSets(db, 'tonal', w.vendorId, [{ movementId: 'mv', muscles: ['chest'] }]);
    }
    for (let mask = 0; mask < 1 << ids.length; mask++) {
      const connected = ids.filter((_, i) => mask & (1 << i));
      const map = muscleMap(db, connected, NOW);
      const training = connected.filter((s) => s !== 'withings');
      if (training.length === 0) {
        expect(map).toBeNull();
        continue;
      }
      const seen = new Set(map?.muscles.flatMap((m) => m.workouts.map((w) => w.source)));
      expect([...seen].sort()).toEqual([...training].sort());
      expect(map?.reading === null).toBe(!connected.includes('tonal'));
    }
  });
});
