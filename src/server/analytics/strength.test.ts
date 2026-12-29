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
  upsertDailyScores,
  upsertMovement,
  upsertWorkoutSummary,
} from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import { type MuscleBreakdown, changeOver, strengthPage } from './strength';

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
    hour = 0,
  }: {
    durationS?: number | null;
    volumeKg?: number | null;
    type?: WorkoutType;
    kind?: string;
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
    name: null,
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
    for (const { rows, noMuscle } of Object.values(page.muscles)) {
      expect(rows).toHaveLength(connected.includes('tonal') ? SEVEN_MUSCLES.length : 0);
      expect(noMuscle).toEqual([]);
    }
    expect(Object.keys(page).sort()).toEqual(['muscles', 'ranges', 'scores', 'training']);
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
    expect(page.muscles.all).toEqual({ rows: [], noMuscle: [] });
    expect(page.scores).toBeNull();
  });

  test('no strength workout at all, or none with a duration or volume, shows as missing rather than zero', () => {
    const db = tempDb();
    workout(db, 'oura', 3, { durationS: 5000, type: 'cardio' });
    expect(strengthPage(db, ['oura'], NOW).training).toBeNull();
    workout(db, 'oura', 4);
    expect(strengthPage(db, ['oura'], NOW).training?.['30d']).toEqual({ sessions: 1, trainingS: null, volumeKg: null });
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
    const month = () => {
      const page = strengthPage(db, ['tonal'], NOW);
      return { ...page.training?.['30d'], muscles: page.muscles['30d'].rows.map((r) => [r.label, r.volumeKg]) };
    };
    const before = month();
    expect(before).toEqual({ sessions: 2, trainingS: 3000, volumeKg: 1300, muscles: [['Legs', 1000], ['Chest', 300]] });
    writeSettings(db, { excludedKinds: ['legday'] });
    expect(month()).toEqual({ sessions: 1, trainingS: 1800, volumeKg: 300, muscles: [['Chest', 300]] });
    writeSettings(db, { excludedKinds: [] });
    expect(month()).toEqual(before);
  });
});

describe('muscles', () => {
  /** Tonal lifts: each a day and the volume of each of its sets by movement (null: none reported). */
  function lifts(db: Database, movements: Record<string, string[]>, done: [daysAgo: number, sets: [string, number | null][]][]) {
    for (const [name, muscleGroups] of Object.entries(movements)) {
      upsertMovement(db, { source: 'tonal', vendorId: name, name: `The ${name}`, muscleGroups, equipment: null });
    }
    for (const [daysAgo, sets] of done) {
      replaceStrengthSets(
        db,
        'tonal',
        workout(db, 'tonal', daysAgo),
        // Weight × reps never adds up to the stored volume, which is the one that counts.
        sets.map(([movementId, volumeKg]) => ({
          movementId,
          startedAt: noon(daysAgo).toISOString(),
          weightKg: 7,
          volumeKg,
          reps: 3,
          oneRepMaxKg: null,
        })),
      );
    }
  }
  const muscles = (db: Database) => strengthPage(db, ['tonal'], NOW).muscles;
  const rows = (b: MuscleBreakdown) => b.rows.map((r) => [r.label, r.scores, r.volumeKg]);
  const total = (b: MuscleBreakdown) => [...b.rows, ...b.noMuscle].reduce((sum, r) => sum + (r.volumeKg ?? 0), 0);

  test('one row per muscle, joined by what each name means: a score named Core and volume under Abdominals are both Abs', () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', [m('Core', 'core', 400), m('Chest', 'upper', 520)]);
    lifts(db, { crunch: ['Abdominals'], press: ['Chest', 'Triceps'], fly: ['pecs'] }, [[10, [['crunch', 50], ['press', 300], ['press', 300], ['fly', 100], ['fly', null]]]]);
    // A movement's volume counts once, toward its first group, so Triceps has none.
    expect(muscles(db)['30d']).toEqual({
      rows: [
        { key: 'chest', label: 'Chest', scores: [520], volumeKg: 700 },
        { key: 'abs', label: 'Abs', scores: [400], volumeKg: 50 },
      ],
      noMuscle: [],
    });
  });

  test('strongest to weakest, ties by name; then those with no score by volume, only in the ranges they have some', () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', [m('Quads', 'lower', 450), m('Biceps', 'upper', 500), m('Back', 'upper', 500), m('Chest', 'upper', 520)]);
    lifts(db, { curl: ['Biceps'], raise: ['Calves'], bridge: ['Glutes'] }, [
      [10, [['curl', 20], ['raise', 100]]],
      [60, [['bridge', 400]]],
    ]);
    const scored = (biceps: number) => [['Chest', [520], null], ['Back', [500], null], ['Biceps', [500], biceps], ['Quads', [450], null]];
    expect(rows(muscles(db)['30d'])).toEqual([...scored(20), ['Calves', [], 100]]);
    expect(rows(muscles(db)['90d'])).toEqual([...scored(20), ['Glutes', [], 400], ['Calves', [], 100]]);
  });

  test("the owner's muscle names decide the row; an unknown or ignored name keeps its own, apart from the muscle it names", () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', [m('Serratus', 'upper', 300), m('Chest', 'upper', 520)]);
    lifts(db, { press: ['Chest'], fly: ['Pecs'], punch: ['serratus'] }, [[10, [['press', 300], ['fly', 100], ['punch', 40]]]]);
    expect(rows(muscles(db).all)).toEqual([['Chest', [520], 400], ['Serratus', [300], 40]]);
    writeSettings(db, { muscleNames: { serratus: 'shoulders', chest: 'ignore' } });
    const all = muscles(db).all;
    expect(rows(all)).toEqual([['Chest', [520], 300], ['Shoulders', [300], 40], ['Chest', [], 100]]);
    expect(new Set(all.rows.map((r) => r.key)).size).toBe(3);
  });

  test('two scores meaning one muscle are both shown, never added or averaged', () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', [m('Lats', 'upper', 455), m('Traps', 'upper', 520), m('Quads', 'lower', 500)]);
    expect(rows(muscles(db).all)).toEqual([['Back', [520, 455], null], ['Quads', [500], null]]);
  });

  test('a movement with no muscle group is listed by name, else id; each range adds up to its sets', () => {
    const db = tempDb();
    lifts(db, { press: ['Chest'], plank: [], hold: [] }, [
      [10, [['press', 300], ['plank', 30], ['hold', 60]]],
      // A movement Tonal never described.
      [100, [['mystery', 700]]],
    ]);
    const by = muscles(db);
    expect(rows(by['30d'])).toEqual([['Chest', [], 300]]);
    expect(by['30d'].noMuscle).toEqual([{ name: 'The hold', volumeKg: 60 }, { name: 'The plank', volumeKg: 30 }]);
    expect(by.all.noMuscle[0]).toEqual({ name: 'mystery', volumeKg: 700 });
    expect([total(by['30d']), total(by['90d']), total(by['1y']), total(by.all)]).toEqual([390, 390, 1090, 1090]);
  });

  test("muscle scores show without a score history; another source's page has none of Tonal's", () => {
    const db = tempDb();
    replaceMuscleScores(db, 'tonal', SEVEN_MUSCLES);
    lifts(db, { press: ['Chest'] }, [[10, [['press', 300]]]]);
    expect(strengthPage(db, ['tonal'], NOW).scores).toBeNull();
    expect(muscles(db)['30d'].rows.map((r) => r.label)).toEqual(['Chest', 'Back', 'Shoulders', 'Quads', 'Glutes', 'Hamstrings', 'Abs']);
    expect(strengthPage(db, ['oura'], NOW).muscles['30d']).toEqual({ rows: [], noMuscle: [] });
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
  });
});
