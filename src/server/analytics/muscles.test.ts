import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, addDays, openDb, replaceWorkoutSets, upsertWorkoutSummary } from '../db';
import { MUSCLES, type MuscleId } from '../muscles';
import { writeSettings } from '../settings';
import { SOURCES, type SourceContext, type SourceId } from '../sources';
import { tonalAdapter } from '../sources/tonal';
import { FAKE_TONAL_PASSWORD, FAKE_TONAL_USERNAME, fakeTonal } from '../sources/tonal.fake';
import { muscleLoads, workoutType } from '../workout-types';
import {
  AGE_MAX_HR,
  EFFORT_NORMAL,
  MODERATE_POINTS,
  POINTS_PER_SET,
  TINTS,
  WINDOW_DAYS,
  ZONE_POINTS_PER_MIN,
} from './muscle-load';
import { type LoadInput, type LoadRow, type MuscleMap, maxHrOn, muscleLoad, muscleMap } from './muscles';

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

let seq = 0;
const row = (source: SourceId, n: number, extra: Partial<LoadRow> = {}): LoadRow => ({
  source,
  vendorId: `${source}-${++seq}`,
  startedAt: daysAgo(n),
  durationS: 1800,
  kind: 'running',
  name: null,
  effort: null,
  hrSeries: null,
  ...extra,
});

const input = (extra: Partial<LoadInput>): LoadInput => ({
  workouts: [],
  sets: new Map(),
  effortHistory: {},
  effortOrder: ['oura', 'peloton', 'tonal', 'withings'],
  maxHeartRate: null,
  today: TODAY,
  ...extra,
});

const muscle = (map: MuscleMap | null, id: MuscleId) => map?.muscles.find((m) => m.id === id);
/** Sets and tint of every muscle with any load. */
const loaded = (map: MuscleMap) =>
  Object.fromEntries(map.muscles.filter((m) => m.sets > 0).map((m) => [m.id, [m.sets, m.tint]]));
const RUN = muscleLoads('running');

describe('recorded sets', () => {
  // A Tonal set lands on each muscle its movement works; the counts sit on the tint thresholds.
  const counts: [MuscleId, number][] = [
    ['chest', TINTS.light],
    ['quads', TINTS.light + 1],
    ['lats', TINTS.strong + 1],
  ];
  function tonal() {
    const workouts: LoadRow[] = [];
    const sets = new Map<string, MuscleId[][]>();
    // Spread over the window's days, one workout per day.
    for (let day = 0; day < WINDOW_DAYS; day++) {
      const w = row('tonal', day, { kind: 'Strength training' });
      workouts.push(w);
      sets.set(
        `tonal:${w.vendorId}`,
        counts.flatMap(([m, n]) => Array.from({ length: Math.floor(n / WINDOW_DAYS) + (day < n % WINDOW_DAYS ? 1 : 0) }, () => [m])),
      );
    }
    // A day before the window: never counted.
    const old = row('tonal', WINDOW_DAYS, { kind: 'Strength training' });
    workouts.push(old);
    sets.set(`tonal:${old.vendorId}`, [['chest'], ['chest'], ['quads', 'lats'], ['calves']]);
    return { workouts, sets };
  }

  test('about 5 or fewer sets is no tint, 5 to 10 light, more than 10 strong; older sets do not count', () => {
    const map = muscleLoad(input(tonal()));
    expect(loaded(map)).toEqual({
      chest: [TINTS.light, 'none'],
      quads: [TINTS.light + 1, 'light'],
      lats: [TINTS.strong + 1, 'strong'],
    });
    expect(map.muscles.map((m) => m.id)).toEqual(MUSCLES.map((m) => m.id));
    expect(muscle(map, 'calves')).toMatchObject({ sets: 0, tint: 'none', workouts: [] });
    for (const m of map.muscles.filter((x) => x.sets > 0)) {
      expect(m.workouts.every((w) => w.basis === 'recorded')).toBe(true);
    }
  });

  test('a workout with recorded sets is counted from them, never estimated as well', () => {
    const w = row('tonal', 0, { kind: 'Strength training', effort: 500, hrSeries: [[0, 180]] });
    const sets = new Map([[`tonal:${w.vendorId}`, [['chest', 'triceps'], [], ['chest']] as MuscleId[][]]]);
    const map = muscleLoad(input({ workouts: [w], sets, maxHeartRate: { kind: 'max', bpm: 190 } }));
    expect(loaded(map)).toEqual({ chest: [2, 'none'], triceps: [1, 'none'] });
  });

  test('sets with no muscles (Tonal did not say) leave the workout to be estimated', () => {
    const w = row('tonal', 0, { kind: 'Strength training' });
    const map = muscleLoad(input({ workouts: [w], sets: new Map([[`tonal:${w.vendorId}`, [[], []]]]) }));
    const share = MODERATE_POINTS / POINTS_PER_SET / muscleLoads('Strength training').length;
    expect(muscle(map, 'chest')?.workouts[0]).toMatchObject({ basis: 'default', sets: oneDecimal(share) });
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
      { id: `peloton:${run.vendorId}`, source: 'peloton', sourceLabel: 'Peloton', name: 'running', startedAt: run.startedAt, sets, basis: 'effort' },
    ]);
  });

  test('without enough history for its source, effort is not used', () => {
    const history = Array.from({ length: EFFORT_NORMAL.minWorkouts - 1 }, (_, i) => ({ startedAt: daysAgo(10 + i), effort: 200 }));
    const map = muscleLoad(input({ workouts: [row('peloton', 1, { effort: 300 })], effortHistory: { peloton: history } }));
    expect(muscle(map, 'quads')?.workouts[0]?.basis).toBe('default');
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

  test('as a moderate session when there is neither effort nor heart rate with a max heart rate', () => {
    // No heart rate at all; and heart rate with no max heart rate or birthday to set its zones.
    for (const hrSeries of [null, series]) {
      const map = muscleLoad(input({ workouts: [row('oura', 0, { hrSeries })] }));
      onRunMuscles(map, MODERATE_POINTS / POINTS_PER_SET);
      expect(muscle(map, 'quads')?.workouts[0]?.basis).toBe('default');
    }
  });

  test('an activity that loads no muscles adds nothing', () => {
    const map = muscleLoad(input({ workouts: [row('oura', 0, { kind: 'yoga' })] }));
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
  const sets = new Map([[`tonal:${lift.vendorId}`, [['quads'], ['quads', 'glutes'], ['chest']] as MuscleId[][]]]);
  const map = muscleLoad(input({ workouts: [lift, run, ride], sets }));
  const moderate = MODERATE_POINTS / POINTS_PER_SET;
  const runShare = moderate / muscleLoads('running').length;
  const rideShare = moderate / muscleLoads('cycling').length;
  expect(muscle(map, 'quads')?.workouts.map((w) => [w.name, w.sets, w.basis])).toEqual([
    ['Evening run', oneDecimal(runShare), 'default'],
    ['Ride', oneDecimal(rideShare), 'default'],
    ['Leg Day', 2, 'recorded'],
  ]);
  expect(muscle(map, 'quads')?.sets).toBe(oneDecimal(2 + runShare + rideShare));
  expect(muscle(map, 'hamstrings')?.workouts.map((w) => w.name)).toEqual(['Evening run']);
  expect(muscle(map, 'chest')?.workouts.map((w) => w.name)).toEqual(['Leg Day']);
});

describe('muscleMap', () => {
  const connect = (db: Database, ...sources: SourceId[]) => {
    for (const s of sources) db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(s, NOW.toISOString());
  };
  const store = (db: Database, source: SourceId, n: number, extra: Partial<WorkoutSummary> = {}) => {
    const kind = extra.kind ?? 'running';
    const summary: WorkoutSummary = {
      source,
      vendorId: `${source}-${++seq}`,
      startedAt: daysAgo(n),
      endedAt: daysAgo(n),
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
    expect(map?.muscles.every((m) => m.sets === 0 && m.tint === 'none')).toBe(true);
  });

  test("Tonal's synced sets land on their movements' muscles", async () => {
    const fake = fakeTonal();
    const syncNow = new Date('2026-06-15T12:00:00Z');
    const ctx: SourceContext = { db: tempDb(), env: {}, fetch: fake.fetch, now: () => syncNow };
    await tonalAdapter.connect.connectWithCredentials(ctx, { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD });
    await tonalAdapter.sync(ctx);
    // Three daily workouts, each two bench sets (chest, triceps), a row (back, biceps) and a squat (quads, glutes).
    const map = muscleMap(ctx.db, ['tonal'], syncNow) as MuscleMap;
    expect(loaded(map)).toEqual({
      chest: [6, 'light'],
      triceps: [6, 'light'],
      lats: [3, 'none'],
      biceps: [3, 'none'],
      quads: [3, 'none'],
      glutes: [3, 'none'],
    });
    expect(muscle(map, 'chest')?.workouts.map((w) => [w.name, w.sets, w.basis])).toEqual([
      ['Full Body Strength', 2, 'recorded'],
      ['Upper Body Burn', 2, 'recorded'],
      ['My Push Day', 2, 'recorded'],
    ]);
  });

  test('a max heart rate set in Settings estimates stored heart rate at once, without a re-sync', () => {
    const db = tempDb();
    store(db, 'oura', 0, { hrSeries: [[0, 190]] });
    expect(muscle(muscleMap(db, ['oura'], NOW), 'quads')?.workouts[0]?.basis).toBe('default');
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    expect(muscle(muscleMap(db, ['oura'], NOW), 'quads')?.workouts[0]?.basis).toBe('heartRate');
  });

  test("an unticked kind leaves a muscle's sets and its list, recorded sets too; ticking brings it back", () => {
    const db = tempDb();
    store(db, 'oura', 0, { kind: 'Walking' });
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
    // Every kind unticked: the card stays, all fresh, rather than vanishing.
    expect(muscleMap(db, ['oura', 'tonal'], NOW)?.muscles.every((m) => m.sets === 0)).toBe(true);
    writeSettings(db, { excludedKinds: [] });
    expect(quads()).toEqual(before);
  });

  test('every combination of sources, none included: shows only connected sources and is absent without a training source', () => {
    const ids = SOURCES.map((s) => s.id);
    const db = tempDb();
    // Every source but Withings has a workout today; Tonal's with recorded sets.
    for (const source of ids.filter((s) => s !== 'withings')) {
      const w = store(db, source, 0, source === 'tonal' ? { kind: 'Strength training' } : {});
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
    }
  });
});
