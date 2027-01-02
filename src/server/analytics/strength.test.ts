import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  localDate,
  openDb,
  replaceStrengthSets,
  upsertDailyScores,
  upsertMovement,
  upsertWorkoutSummary,
} from '../db';
import { MUSCLES, type ReportedMuscles } from '../muscles';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import type { RangeId } from './ranges';
import { type MuscleRow, type StrengthPage, strengthPage } from './strength';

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
    name = null,
    muscleShares = null,
  }: {
    durationS?: number | null;
    volumeKg?: number | null;
    type?: WorkoutType;
    kind?: string;
    /** Hours after noon it starts. */
    hour?: number;
    name?: string | null;
    muscleShares?: ReportedMuscles | null;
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
    muscleShares,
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

/** A range's totals as [sessions, training time, volume] values, or as [value, change] pairs. */
const totals = (page: StrengthPage, range: RangeId) => page.training?.[range].map((t) => t.value);
const changes = (page: StrengthPage, range: RangeId) => page.training?.[range].map((t) => [t.value, t.change, t.against]);

/** The rows with any figure in the range. */
const worked = (rows: MuscleRow[]) => rows.filter((r) => r.timeS > 0 || r.volumeKg !== null);

const IDS: SourceId[] = SOURCES.map((s) => s.id);
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('builds without errors; a missing source adds nothing, and scores need the score source', () => {
    const db = tempDb();
    // Each source's at its own hour, so none is a session another recorded too.
    for (const [i, id] of IDS.entries()) workout(db, id, 5, { durationS: 600, volumeKg: 100, hour: i });
    scoreHistory(db);
    const page = strengthPage(db, connected, NOW);
    expect(totals(page, 'all')).toEqual(connected.length ? [connected.length, 600 * connected.length, 100 * connected.length] : undefined);
    expect(page.scores !== null).toBe(connected.includes('tonal'));
    for (const rows of Object.values(page.muscles)) {
      expect(rows).toHaveLength(connected.length ? MUSCLES.length : 0);
      // No sets and no title clue: each workout's time is spread over all twelve.
      expect(rows.reduce((sum, r) => sum + r.timeS, 0)).toBeCloseTo(600 * connected.length, 6);
    }
    expect(Object.keys(page).sort()).toEqual(['muscles', 'ranges', 'region', 'scores', 'training']);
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
    expect(page.training?.['30d'].map((t) => t.label)).toEqual(['Sessions', 'Training time', 'Volume']);
    expect(page.ranges.map((r) => [r.id, totals(page, r.id)])).toEqual([
      ['30d', [2, 3000, 1000]],
      ['90d', [3, 6600, 1000]],
      ['1y', [4, 9000, 1500]],
      ['all', [5, 9600, 1500]],
    ]);
    expect(page.scores).toBeNull();
  });

  test('no strength workout at all, or none with a duration or volume, shows as missing rather than zero', () => {
    const db = tempDb();
    workout(db, 'oura', 3, { durationS: 5000, type: 'cardio' });
    expect(strengthPage(db, ['oura'], NOW).training).toBeNull();
    workout(db, 'oura', 4);
    expect(totals(strengthPage(db, ['oura'], NOW), '30d')).toEqual([1, null, null]);
  });

  test("each total's change is against the period of the same length just before; all time has none", () => {
    const db = tempDb();
    workout(db, 'oura', 5, { durationS: 1800, volumeKg: 200 });
    workout(db, 'oura', 10, { durationS: 1200 });
    // The 30 days before the last 30: days 30 to 59 ago.
    workout(db, 'oura', 40, { durationS: 2000, volumeKg: 400 });
    const page = strengthPage(db, ['oura'], NOW);
    const previous = (value: number | null, change: number | null) => [value, change, 'previous' as const];
    expect(changes(page, '30d')).toEqual([previous(2, 100), previous(3000, 50), previous(200, -50)]);
    // Nothing in the 90 days before the last 90.
    expect(changes(page, '90d')).toEqual([previous(3, null), previous(5000, null), previous(600, null)]);
    expect(changes(page, 'all')).toEqual([previous(3, null), previous(5000, null), previous(600, null)]);
  });

  test('a range with no strength workout is a dash for every total, sessions included, with no change', () => {
    const db = tempDb();
    workout(db, 'oura', 40, { durationS: 2000, volumeKg: 400 });
    const page = strengthPage(db, ['oura'], NOW);
    expect(changes(page, '30d')).toEqual([[null, null, 'previous'], [null, null, 'previous'], [null, null, 'previous']]);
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
      durationS: 40,
    });
    replaceStrengthSets(db, 'tonal', bench, [set('b', 300, 3)]);
    replaceStrengthSets(db, 'tonal', legs, [set('s', 1000, 4)]);
    const month = () => {
      const page = strengthPage(db, ['tonal'], NOW);
      return { totals: totals(page, '30d'), muscles: worked(page.muscles['30d']).map((r) => [r.label, r.timeS, r.volumeKg]) };
    };
    const before = month();
    expect(before).toEqual({ totals: [2, 3000, 1300], muscles: [['Legs', 40, 1000], ['Chest', 40, 300]] });
    writeSettings(db, { excludedKinds: ['legday'] });
    expect(month()).toEqual({ totals: [1, 1800, 300], muscles: [['Chest', 40, 300]] });
    writeSettings(db, { excludedKinds: [] });
    expect(month()).toEqual(before);
  });
});

type Lift = [movement: string, durationS: number | null, volumeKg: number | null];
const movements = (db: Database, groups: Record<string, string[]>) => {
  for (const [name, muscleGroups] of Object.entries(groups)) {
    upsertMovement(db, { source: 'tonal', vendorId: name, name: `The ${name}`, muscleGroups, equipment: null });
  }
};
/** A Tonal workout with these sets. Weight × reps and the workout's own duration never match the sets', which count. */
const lift = (db: Database, daysAgo: number, sets: Lift[]) =>
  replaceStrengthSets(
    db,
    'tonal',
    workout(db, 'tonal', daysAgo, { durationS: 5000 }),
    sets.map(([movementId, durationS, volumeKg]) => ({
      movementId,
      startedAt: noon(daysAgo).toISOString(),
      weightKg: 7,
      volumeKg,
      reps: 3,
      oneRepMaxKg: null,
      durationS,
    })),
  );
describe('muscles', () => {
  const muscles = (db: Database, connected: SourceId[] = ['tonal']) => strengthPage(db, connected, NOW).muscles;
  const figures = (rows: MuscleRow[]) => worked(rows).map((r) => [r.label, r.timeS, r.timePct, r.volumeKg]);

  test('the first listed muscle gets a set whole and every other half, time and volume alike; percents are of the summed muscle time', () => {
    const db = tempDb();
    movements(db, { press: ['Chest', 'Triceps', 'Shoulders'], crunch: ['Abdominals'] });
    lift(db, 10, [['press', 40, 300], ['press', 20, 100], ['crunch', 30, 50]]);
    lift(db, 60, [['crunch', 90, 10]]);
    const month = [['Chest', 60, 40, 400], ['Shoulders', 30, 20, 200], ['Triceps', 30, 20, 200], ['Abs', 30, 20, 50]];
    const quarter = [['Abs', 120, 50, 60], ['Chest', 60, 25, 400], ['Shoulders', 30, 13, 200], ['Triceps', 30, 13, 200]];
    const by = muscles(db);
    expect([by['30d'], by['90d'], by['1y'], by.all].map(figures)).toEqual([month, quarter, quarter, quarter]);
  });

  test('two names for one muscle credit it once, at the first one\'s weight; a movement that names none credits nothing', () => {
    const db = tempDb();
    movements(db, { row: ['Lats', 'Traps', 'Biceps'], curl: ['Biceps', 'Lats', 'Back'], plank: [] });
    lift(db, 10, [['row', 40, 200], ['curl', 20, 100], ['plank', 60, 30], ['mystery', 60, 700]]);
    expect(figures(muscles(db).all)).toEqual([['Back', 50, 56, 250], ['Biceps', 40, 44, 200]]);
  });

  test('a timed hold with no volume adds time; a set with no duration adds none, and its workout\'s length never stands in', () => {
    const db = tempDb();
    movements(db, { plank: ['Abs'], press: ['Chest'] });
    lift(db, 10, [['plank', 60, null], ['press', null, 300]]);
    expect(figures(muscles(db)['30d'])).toEqual([['Abs', 60, 100, null], ['Chest', 0, 0, 300]]);

    const none = tempDb();
    movements(none, { press: ['Chest'] });
    lift(none, 10, [['press', null, null]]);
    expect(muscles(none).all.map((r) => [r.timeS, r.timePct])).toEqual(MUSCLES.map(() => [0, null]));
  });

  test('a workout without sets spreads its duration by reported shares, else by its title, else evenly, and adds no volume', () => {
    const time = (options: Parameters<typeof workout>[3]) => {
      const db = tempDb();
      workout(db, 'peloton', 10, { durationS: 1200, volumeKg: 500, ...options });
      return figures(muscles(db, ['peloton'])['30d']);
    };
    expect(time({ name: 'Core Strength', muscleShares: { quads: 3, low_back: 1 } })).toEqual([['Quads', 900, 75, null], ['Back', 300, 25, null]]);
    expect(time({ name: '20 min Core Strength' })).toEqual([['Abs', 600, 50, null], ['Obliques', 600, 50, null]]);
    expect(time({ name: '20 min Strength' }).map((r) => r[1])).toEqual(MUSCLES.map(() => 100));
    expect(time({ durationS: null })).toEqual([]);
  });

  test('a session two sources recorded counts once, by its sets, whichever record leads', () => {
    const db = tempDb();
    movements(db, { press: ['Chest'] });
    lift(db, 10, [['press', 40, 300]]);
    // Oura's record is the session's first member and, ranked first for the name, its lead; it has no sets.
    workout(db, 'oura', 10, { durationS: 5000, name: 'Lower Body Strength' });
    writeSettings(db, { measureSources: { workoutName: ['oura'] } });
    const page = strengthPage(db, ['tonal', 'oura'], NOW);
    expect(totals(page, 'all')?.[0]).toBe(1);
    expect(figures(page.muscles.all)).toEqual([['Chest', 40, 100, 300]]);
  });

  test('all twelve muscles are listed in every range once there is a strength workout, the untrained ones last at 0%', () => {
    const db = tempDb();
    movements(db, { press: ['Chest'] });
    expect(muscles(db).all).toEqual([]);
    lift(db, 10, [['press', 40, 300]]);
    const others = MUSCLES.map((m) => m.label as string).filter((l) => l !== 'Chest').sort();
    for (const rows of Object.values(muscles(db))) {
      expect(rows.map((r) => [r.label, r.timePct])).toEqual([['Chest', 100], ...others.map((l) => [l, 0])]);
    }
  });

  test("the owner's muscle names decide the row; an unknown or ignored name keeps its own, apart from the muscle it names", () => {
    const db = tempDb();
    movements(db, { press: ['Chest'], fly: ['Pecs'], punch: ['serratus'] });
    lift(db, 10, [['press', 50, 300], ['fly', 30, 100], ['punch', 20, 40]]);
    expect(figures(muscles(db).all)).toEqual([['Chest', 80, 80, 400], ['serratus', 20, 20, 40]]);
    writeSettings(db, { muscleNames: { serratus: 'shoulders', chest: 'ignore' } });
    const all = muscles(db).all;
    expect(figures(all)).toEqual([['Chest', 50, 50, 300], ['Chest', 30, 30, 100], ['Shoulders', 20, 20, 40]]);
    expect(new Set(all.map((r) => r.key)).size).toBe(MUSCLES.length + 1);
  });

  test('the previous volume is that of the same number of days just before the range, credited alike; all time has none', () => {
    const db = tempDb();
    movements(db, { press: ['Chest', 'Triceps'], punch: ['Serratus'] });
    // The first and last day of the 30 days, of the 30 before them, and the day before those.
    for (const [daysAgo, kg] of [[0, 1], [29, 2], [30, 10], [59, 20], [60, 400]] as const) lift(db, daysAgo, [['press', 30, kg]]);
    lift(db, 45, [['punch', 30, 8]]);
    const chest = (rows: MuscleRow[]) => rows.filter((r) => r.previousVolumeKg !== null || r.key === 'chest').map((r) => [r.label, r.volumeKg, r.previousVolumeKg]);
    const by = muscles(db);
    expect(chest(by['30d'])).toEqual([['Chest', 3, 30], ['Triceps', 1.5, 15], ['Serratus', null, 8]]);
    expect(chest(by['90d'])).toEqual([['Chest', 433, null]]);
    expect(chest(by.all)).toEqual([['Chest', 433, null]]);
  });

  test('the previous time is that of the same number of days just before the range, classes without sets included; all time has none', () => {
    const db = tempDb();
    movements(db, { press: ['Chest', 'Triceps'] });
    lift(db, 5, [['press', 60, 100]]);
    lift(db, 35, [['press', 40, 50]]);
    // A class without sets, 40 days ago: its 1200 s spread evenly over the twelve muscles.
    workout(db, 'peloton', 40, { durationS: 1200, name: '20 min Strength' });
    const time = (rows: MuscleRow[]) => rows.filter((r) => r.key === 'chest' || r.key === 'triceps' || r.key === 'quads').map((r) => [r.label, r.timeS, r.previousTimeS, r.previousVolumeKg]);
    const by = muscles(db, ['tonal', 'peloton']);
    expect(time(by['30d'])).toEqual([['Chest', 60, 140, 50], ['Triceps', 30, 120, 25], ['Quads', 0, 100, null]]);
    // The 90 days before the last 90 had nothing.
    expect(time(by['90d']).map((r) => r[2])).toEqual([null, null, null]);
    expect(time(by.all).map((r) => r[2])).toEqual([null, null, null]);
  });
});

describe('region filter', () => {
  const page = (db: Database, region: string | null, connected: SourceId[] = ['tonal']) => strengthPage(db, connected, NOW, region);
  const rows = (p: StrengthPage, range: RangeId = '30d') => p.muscles[range].map((r) => [r.label, r.timeS, r.timePct, r.volumeKg]);
  const byKey = (p: StrengthPage) => new Map(p.muscles['30d'].map(({ timePct: _, ...r }) => [r.key, r]));

  /** The docs' example: a 40 s chest-then-triceps set and a 30 s glutes-then-back set, in one Tonal workout. */
  const example = (db: Database) => {
    movements(db, { press: ['Chest', 'Triceps'], thrust: ['Glutes', 'Back'] });
    lift(db, 10, [['press', 40, 300], ['thrust', 30, 200]]);
  };

  test("a movement's time and volume count toward its first muscle's region only; the rows keep their own credits", () => {
    const db = tempDb();
    example(db);
    // Every region: the workout's own length and no workout volume, as before.
    expect(totals(page(db, null), '30d')).toEqual([1, 5000, null]);
    const upper = page(db, 'upper');
    expect(upper.region).toBe('upper');
    expect(totals(upper, '30d')).toEqual([1, 40, 300]);
    // Back's half of the thrust is not in Upper's time, but its row shows it; percents are of the shown rows.
    expect(rows(upper)).toEqual([
      ['Chest', 40, 53, 300],
      ['Triceps', 20, 27, 150],
      ['Back', 15, 20, 100],
      ['Biceps', 0, 0, null],
      ['Forearms', 0, 0, null],
      ['Shoulders', 0, 0, null],
    ]);
    const lower = page(db, 'lower');
    expect(totals(lower, '30d')).toEqual([1, 30, 200]);
    expect(rows(lower)).toEqual([['Glutes', 30, 100, 200], ['Calves', 0, 0, null], ['Hamstrings', 0, 0, null], ['Quads', 0, 0, null]]);
    // No core movement: dashes, not "no strength workouts", and the two core rows at nothing.
    const core = page(db, 'core');
    expect(totals(core, '30d')).toEqual([null, null, null]);
    expect(rows(core)).toEqual([['Abs', 0, null, null], ['Obliques', 0, null, null]]);
    // A row's figures are the same under its region as under every region.
    const all = byKey(page(db, null));
    for (const p of [upper, lower, core]) for (const [key, r] of byKey(p)) expect(all.get(key)).toEqual(r);
  });

  test('a class without sets counts toward each region by its shares of the muscles, with no volume', () => {
    const db = tempDb();
    workout(db, 'peloton', 10, { durationS: 1200, volumeKg: 500, muscleShares: { quads: 3, chest: 1 } });
    const t = (region: string | null) => totals(page(db, region, ['peloton']), '30d');
    expect(t(null)).toEqual([1, 1200, 500]);
    expect(t('lower')).toEqual([1, 900, null]);
    expect(t('upper')).toEqual([1, 300, null]);
    expect(t('core')).toEqual([null, null, null]);
  });

  test('the change is against the period before, narrowed alike', () => {
    const db = tempDb();
    movements(db, { press: ['Chest'], squat: ['Quads'] });
    lift(db, 10, [['press', 40, 300], ['squat', 100, 900]]);
    lift(db, 40, [['press', 20, 100]]);
    const previous = (value: number | null, change: number | null) => [value, change, 'previous' as const];
    expect(changes(page(db, 'upper'), '30d')).toEqual([previous(1, 0), previous(40, 100), previous(300, 200)]);
    expect(changes(page(db, 'lower'), '30d')).toEqual([previous(1, null), previous(100, null), previous(900, null)]);
    expect(page(db, 'upper').muscles['30d'].find((r) => r.key === 'chest')).toMatchObject({ previousTimeS: 20, previousVolumeKg: 100 });
  });

  test("a movement whose first name is unknown, ignored or missing, and a source's own names, show under every region only", () => {
    const db = tempDb();
    movements(db, { punch: ['serratus', 'Chest'], plank: [], press: ['Chest'] });
    lift(db, 10, [['punch', 30, 40], ['plank', 60, null], ['press', 10, 50]]);
    expect(totals(page(db, 'upper'), '30d')).toEqual([1, 10, 50]);
    expect(page(db, 'upper').muscles['30d'].some((r) => r.key.startsWith('name:'))).toBe(false);
    expect(page(db, null).muscles['30d'].some((r) => r.label === 'serratus')).toBe(true);
    writeSettings(db, { muscleNames: { chest: 'ignore' } });
    expect(totals(page(db, 'upper'), '30d')).toEqual([null, null, null]);
  });

  test("under a region the scores are that region's one tile; any other value is every region", () => {
    const db = tempDb();
    scoreHistory(db);
    upsertDailyScores(db, { source: 'tonal', day: dayAgo(5), strengthLower: 300, strengthCore: 200 });
    example(db);
    const all = page(db, null);
    expect(all.scores?.tiles.map((t) => t.region)).toEqual(['overall', 'upper', 'lower', 'core']);
    for (const region of ['upper', 'lower', 'core'] as const) {
      const scores = page(db, region).scores;
      expect(scores?.tiles.map((t) => t.region)).toEqual([region]);
      expect(scores?.tiles[0]).toEqual(all.scores?.tiles.find((t) => t.region === region));
      expect(scores?.history).toEqual(all.scores?.history);
    }
    expect(all.region).toBeNull();
    expect(page(db, 'bogus')).toEqual(all);
  });
});

describe('scores', () => {
  /** A change against the last reading before the range, or against the first reading. */
  const start = (change: number | null) => ({ change, against: 'start' as const });
  const first = (change: number | null) => ({ change, against: 'first' as const });

  test('a tile per series with readings, with its change over each range', () => {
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
      { region: 'overall', label: 'Overall', change: { '30d': start(9), '90d': start(20), '1y': first(20), all: first(20) } },
      { region: 'upper', label: 'Upper body', change: { '30d': start(4), '90d': first(4), '1y': first(4), all: first(4) } },
    ]);
  });
});
