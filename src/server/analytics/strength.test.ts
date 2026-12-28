import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  localDate,
  type MuscleScore,
  openDb,
  replaceMuscleScores,
  replaceStrengthSets,
  replaceWorkoutSets,
  upsertDailyScores,
  upsertMovement,
  upsertWorkoutSummary,
} from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import type { ReportedMuscles } from '../muscles';
import type { WorkoutType } from '../workout-types';
import { RECENT_WORKOUTS, changeOver, strengthPage } from './strength';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-strength-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
const dayAgo = (n: number) => localDate(noon(n));

function workout(
  db: Database,
  source: SourceId,
  daysAgo: number,
  {
    durationS = null,
    volumeKg = null,
    type = 'strength',
    kind = type === 'strength' ? 'Strength training' : 'Running',
    name = null,
    muscleShares = null,
    hour = 0,
  }: {
    durationS?: number | null;
    volumeKg?: number | null;
    type?: WorkoutType;
    kind?: string;
    name?: string | null;
    muscleShares?: ReportedMuscles | null;
    /** Hours after noon it starts. */
    hour?: number;
  } = {},
): string {
  const vendorId = `${source}-${daysAgo}${hour ? `-${hour}` : ''}`;
  const start = new Date(noon(daysAgo).getTime() + hour * 3_600_000);
  upsertWorkoutSummary(db, {
    source,
    vendorId,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + 1_800_000).toISOString(),
    kind,
    workoutType: type,
    name,
    durationS,
    calories: null,
    distanceM: null,
    avgHr: null,
    maxHr: null,
    output: null,
    effort: null,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg,
    hrSeries: null,
    intensity: null,
    muscleShares,
  });
  return vendorId;
}

/** Strength from Oura and Peloton, and one cardio workout that must not count. */
function twoSources(db: Database) {
  workout(db, 'oura', 5, { durationS: 1800 });
  workout(db, 'oura', 60, { durationS: 3600 });
  workout(db, 'peloton', 10, { durationS: 1200, volumeKg: 1000 });
  workout(db, 'peloton', 200, { durationS: 2400, volumeKg: 500 });
  workout(db, 'peloton', 400, { durationS: 600 });
  workout(db, 'oura', 3, { durationS: 5000, volumeKg: 9999, type: 'cardio' });
}

/** Scores for the score source: overall on four days, upper on three, no lower or core. */
function scoreHistory(db: Database) {
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(100), strength: 400 });
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(40), strength: 440, strengthUpper: 500 });
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(10), strength: 460, strengthUpper: 510 });
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(2), strength: 480, strengthUpper: 520 });
}

const m = (muscle: string, region: MuscleScore['region'], score: number): MuscleScore => ({ muscle, region, score, updatedAt: null });
const SEVEN_MUSCLES: MuscleScore[] = [
  m('Abs', 'core', 400),
  m('Back', 'upper', 500),
  m('Chest', 'upper', 520),
  m('Glutes', 'lower', 460),
  m('Hamstrings', 'lower', 440),
  m('Quads', 'lower', 470),
  m('Shoulders', 'upper', 480),
];

const IDS: SourceId[] = SOURCES.map((s) => s.id);
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('builds without errors; a missing source adds nothing, and scores need the score source', () => {
    const db = tempDb();
    // Each source's at its own hour, so none is a session another recorded too.
    for (const [i, id] of IDS.entries()) workout(db, id, 5, { durationS: 600, volumeKg: 100, hour: i });
    scoreHistory(db);
    replaceMuscleScores(db, 'tonal', SEVEN_MUSCLES);
    const page = strengthPage(db, connected, NOW);
    expect(page.training?.all.sessions ?? 0).toBe(connected.length);
    expect(page.training?.all.trainingS ?? null).toBe(connected.length ? 600 * connected.length : null);
    expect(page.scores !== null).toBe(connected.includes('tonal'));
    expect(page.scores?.muscles !== null && page.scores?.muscles !== undefined).toBe(connected.includes('tonal'));
    expect(page.workouts === null).toBe(connected.length === 0);
    for (const w of page.workouts ?? []) expect(connected).toContain(w.source);
  });
});

describe('recent workouts', () => {
  test("each with name, day, duration and the muscles known: reported shares, recorded sets, a telling title; a title with no clue names none", () => {
    const db = tempDb();
    workout(db, 'peloton', 1, {
      kind: 'strength',
      name: '20 min Full Body Strength',
      durationS: 1200,
      muscleShares: { glutes: 0.4, abs: 0.35, back: 0.25 },
    });
    const lift = workout(db, 'tonal', 2, { name: 'Upper Body Burn', durationS: 2400 });
    replaceWorkoutSets(db, 'tonal', lift, [
      { movementId: 'b', muscles: ['chest', 'triceps'] },
      { movementId: 'r', muscles: ['back'] },
    ]);
    workout(db, 'peloton', 3, { kind: 'strength', name: '20 min Barre', durationS: 1200 });
    workout(db, 'peloton', 4, { kind: 'strength', name: '15 min Bodyweight Strength', durationS: 900 });
    workout(db, 'oura', 5, { type: 'cardio', durationS: 1800 });
    const page = strengthPage(db, ['oura', 'peloton', 'tonal'], NOW);
    expect(page.workouts).toEqual([
      {
        id: 'peloton:peloton-1',
        source: 'peloton',
        sourceLabel: 'Peloton',
        name: '20 min Full Body Strength',
        day: dayAgo(1),
        durationS: 1200,
        muscles: ['abs', 'back', 'glutes'],
      },
      expect.objectContaining({ source: 'tonal', name: 'Upper Body Burn', day: dayAgo(2), muscles: ['chest', 'triceps', 'back'] }),
      expect.objectContaining({ name: '20 min Barre', muscles: ['abs', 'quads', 'glutes', 'hamstrings', 'calves'] }),
      expect.objectContaining({ name: '15 min Bodyweight Strength', muscles: [] }),
    ]);
  });

  test("a workout's muscles follow the owner's muscle names, with no re-sync", () => {
    const db = tempDb();
    workout(db, 'peloton', 1, { kind: 'strength', name: 'Full Body Strength', muscleShares: { core: 60, serratus: 40 } });
    const lift = workout(db, 'tonal', 2, { name: 'Upper Body Burn' });
    replaceWorkoutSets(db, 'tonal', lift, [{ movementId: 'b', muscles: ['Chest', 'Triceps'] }]);
    const muscles = () => strengthPage(db, ['peloton', 'tonal'], NOW).workouts?.map((w) => w.muscles);
    expect(muscles()).toEqual([['abs'], ['chest', 'triceps']]);
    writeSettings(db, { muscleNames: { serratus: 'shoulders', chest: 'ignore' } });
    expect(muscles()).toEqual([['shoulders', 'abs'], ['triceps']]);
  });

  test('newest first, at most RECENT_WORKOUTS, a session two sources recorded once, and none without strength workouts', () => {
    const db = tempDb();
    for (let d = 0; d < RECENT_WORKOUTS + 5; d++) workout(db, 'peloton', d, { kind: 'strength' });
    // Oura recorded the newest Peloton class too.
    workout(db, 'oura', 0);
    const listed = strengthPage(db, ['oura', 'peloton'], NOW).workouts ?? [];
    expect(listed).toHaveLength(RECENT_WORKOUTS);
    expect(listed.map((w) => w.day)).toEqual(Array.from({ length: RECENT_WORKOUTS }, (_, d) => dayAgo(d)));
    expect(listed.every((w) => w.source === 'peloton')).toBe(true);

    const cardioOnly = tempDb();
    workout(cardioOnly, 'oura', 1, { type: 'cardio' });
    expect(strengthPage(cardioOnly, ['oura'], NOW).workouts).toBeNull();
  });
});

describe('training', () => {
  test("every connected source's strength workouts per range; cardio is left out and there are no scores", () => {
    const db = tempDb();
    twoSources(db);
    const page = strengthPage(db, ['oura', 'peloton'], NOW);
    expect(page.ranges.map((r) => [r.id, r.since])).toEqual([
      ['30d', dayAgo(29)],
      ['90d', dayAgo(89)],
      ['1y', dayAgo(364)],
      ['all', null],
    ]);
    const figures = Object.entries(page.training ?? {}).map(([id, f]) => [id, f.sessions, f.trainingS, f.volumeKg]);
    expect(figures).toEqual([
      ['30d', 2, 3000, 1000],
      ['90d', 3, 6600, 1000],
      ['1y', 4, 9000, 1500],
      ['all', 5, 9600, 1500],
    ]);
    expect(page.training?.all.volumeBy).toBeNull();
    expect(page.scores).toBeNull();
  });

  test('no strength workout at all, or none with a duration or volume, shows as missing rather than zero', () => {
    const db = tempDb();
    workout(db, 'oura', 3, { durationS: 5000, type: 'cardio' });
    expect(strengthPage(db, ['oura'], NOW).training).toBeNull();
    workout(db, 'oura', 4);
    expect(strengthPage(db, ['oura'], NOW).training?.['30d']).toEqual({ sessions: 1, trainingS: null, volumeKg: null, volumeBy: null });
  });

  test('volume is by muscle group when every movement names one, otherwise by movement', () => {
    const db = tempDb();
    const recent = workout(db, 'tonal', 10);
    const old = workout(db, 'tonal', 100);
    const movement = (vendorId: string, name: string, muscleGroups: string[]) =>
      upsertMovement(db, { source: 'tonal', vendorId, name, muscleGroups, equipment: null });
    movement('b', 'Bench Press', ['Chest', 'Triceps']);
    movement('r', 'Row', ['Back']);
    movement('f', 'Fly', ['Chest']);
    movement('p', 'Plank', []);
    const set = (movementId: string, weightKg: number | null, reps: number | null, volumeKg: number | null, daysAgo: number) => ({
      movementId,
      startedAt: noon(daysAgo).toISOString(),
      weightKg,
      volumeKg,
      reps,
      oneRepMaxKg: null,
    });
    replaceStrengthSets(db, 'tonal', recent, [
      // Each set's stored volume counts, never weight × reps (Tonal's weight is per cable).
      set('b', 15, 10, 300, 10),
      set('b', 15, 10, 300, 10),
      set('r', 30, 3, 200, 10),
      set('f', 10, 10, 100, 10),
      // A set with no volume adds nothing to a volume breakdown, even with weight and reps.
      set('r', 50, 10, null, 10),
      set('p', null, 1, null, 10),
    ]);
    // A movement the source never described.
    replaceStrengthSets(db, 'tonal', old, [set('s', 70, 10, 700, 100)]);
    const page = strengthPage(db, ['tonal'], NOW);
    expect(page.training?.['30d'].volumeBy).toEqual({
      by: 'muscle',
      groups: [
        { name: 'Chest', volumeKg: 700 },
        { name: 'Back', volumeKg: 200 },
      ],
    });
    // The older workout's movement has no muscle group or name, so its id stands in.
    expect(page.training?.all.volumeBy).toEqual({
      by: 'movement',
      groups: [
        { name: 's', volumeKg: 700 },
        { name: 'Bench Press', volumeKg: 600 },
        { name: 'Row', volumeKg: 200 },
        { name: 'Fly', volumeKg: 100 },
      ],
    });
    // A source that is not connected adds no movements.
    expect(strengthPage(db, ['oura'], NOW).training).toBeNull();
  });

  test('an unticked kind leaves sessions, training time and volume by muscle, sets included; ticking brings it back', () => {
    const db = tempDb();
    const bench = workout(db, 'tonal', 3, { durationS: 1800, volumeKg: 300, kind: 'Upper Push' });
    const legs = workout(db, 'tonal', 4, { durationS: 1200, volumeKg: 1000, kind: 'Leg Day' });
    upsertMovement(db, { source: 'tonal', vendorId: 'b', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null });
    upsertMovement(db, { source: 'tonal', vendorId: 's', name: 'Squat', muscleGroups: ['Legs'], equipment: null });
    const set = (movementId: string, volumeKg: number, daysAgo: number) => ({
      movementId,
      startedAt: noon(daysAgo).toISOString(),
      weightKg: volumeKg / 10,
      volumeKg,
      reps: 10,
      oneRepMaxKg: null,
    });
    replaceStrengthSets(db, 'tonal', bench, [set('b', 300, 3)]);
    replaceStrengthSets(db, 'tonal', legs, [set('s', 1000, 4)]);
    const month = () => strengthPage(db, ['tonal'], NOW).training?.['30d'];
    const before = month();
    expect(before).toEqual({
      sessions: 2,
      trainingS: 3000,
      volumeKg: 1300,
      volumeBy: { by: 'muscle', groups: [{ name: 'Legs', volumeKg: 1000 }, { name: 'Chest', volumeKg: 300 }] },
    });
    writeSettings(db, { excludedKinds: ['legday'] });
    expect(month()).toEqual({
      sessions: 1,
      trainingS: 1800,
      volumeKg: 300,
      volumeBy: { by: 'muscle', groups: [{ name: 'Chest', volumeKg: 300 }] },
    });
    writeSettings(db, { excludedKinds: [] });
    expect(month()).toEqual(before);
  });
});

describe('changeOver', () => {
  const r = (day: string, value: number) => ({ day, value });
  test('compares the latest reading with the last one before the range', () => {
    expect(changeOver([r('2026-01-01', 400), r('2026-05-01', 440), r('2026-06-10', 484)], '2026-05-17')).toBe(10);
  });
  test('with no reading before the range, compares with the first one in it', () => {
    expect(changeOver([r('2026-05-20', 400), r('2026-06-10', 500)], '2026-05-17')).toBe(25);
  });
  test('all time compares with the first reading', () => {
    expect(changeOver([r('2025-01-01', 400), r('2026-05-20', 420), r('2026-06-10', 500)], null)).toBe(25);
  });
  test('a single reading, or no reading in the range since the baseline, has nothing to compare', () => {
    expect(changeOver([r('2026-06-10', 500)], '2026-05-17')).toBeNull();
    expect(changeOver([r('2026-06-10', 500)], null)).toBeNull();
    expect(changeOver([], null)).toBeNull();
  });
});

describe('scores', () => {
  test('a tile per series with readings: the latest and its change over each range', () => {
    const db = tempDb();
    scoreHistory(db);
    const scores = strengthPage(db, ['tonal'], NOW).scores;
    expect(scores?.history.map((p) => [p.overall, p.upper, p.lower, p.core])).toEqual([
      [400, null, null, null],
      [440, 500, null, null],
      [460, 510, null, null],
      [480, 520, null, null],
    ]);
    expect(scores?.tiles).toEqual([
      { region: 'overall', label: 'Overall', current: 480, change: { '30d': 9, '90d': 20, '1y': 20, all: 20 } },
      { region: 'upper', label: 'Upper body', current: 520, change: { '30d': 4, '90d': 4, '1y': 4, all: 4 } },
    ]);
    expect(scores?.muscles).toBeNull();
  });

  test('with the score source connected but no score yet, there is no score section', () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', SEVEN_MUSCLES);
    expect(strengthPage(db, ['tonal'], NOW).scores).toBeNull();
  });

  test('with four muscles the weakest list holds the one left; ties rank by name; empty regions are left out', () => {
    const db = tempDb();
    scoreHistory(db);
    replaceMuscleScores(db, 'tonal', [m('Chest', 'upper', 520), m('Back', 'upper', 500), m('Biceps', 'upper', 500), m('Quads', 'lower', 450)]);
    const muscles = strengthPage(db, ['tonal'], NOW).scores?.muscles;
    expect(muscles?.strongest.map((x) => x.muscle)).toEqual(['Chest', 'Back', 'Biceps']);
    expect(muscles?.weakest.map((x) => [x.rank, x.muscle])).toEqual([[4, 'Quads']]);
    expect(muscles?.groups.map((g) => g.region)).toEqual(['upper', 'lower']);
  });
});
