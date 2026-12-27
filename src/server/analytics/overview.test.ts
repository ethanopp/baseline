import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { changeBetween, type KpiSection, kpiTiles, percentChange } from './overview';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-overview-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Noon, server-local, n days before NOW. */
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
const day = (n: number) => localDate(noon(n));

function weigh(db: Database, source: string, daysAgo: number, grams: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, 1, ?, ?, -3)').run(
    source,
    `${source}-${daysAgo}`,
    noon(daysAgo).toISOString(),
    grams,
  );
}

/** One body_measures row of a Withings type, value × 10^unit as received. */
function measure(db: Database, type: number, daysAgo: number, value: number, unit = -1) {
  db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', ?, ?, ?, ?, ?)").run(
    `${type}-${daysAgo}`,
    type,
    noon(daysAgo).toISOString(),
    value,
    unit,
  );
}

function workout(
  db: Database,
  source: string,
  daysAgo: number,
  durationS: number | null = 1800,
  extra: Partial<WorkoutSummary> = {},
) {
  const start = noon(daysAgo);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}${extra.kind ?? ''}`,
    startedAt: start.toISOString(),
    // A record without a duration figure still ran for its start-to-end span.
    endedAt: new Date(start.getTime() + (durationS ?? 1800) * 1000).toISOString(),
    kind: 'walking',
    workoutType: 'cardio',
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
    volumeKg: null,
    hrSeries: null,
    intensity: null,
    ...extra,
  });
}

const all = (sections: KpiSection[]) => sections.flatMap((s) => s.tiles);
const tile = (sections: KpiSection[], id: string) => all(sections).find((t) => t.id === id);

describe('windows', () => {
  test('29 days ago is the current window; 30 days ago is the previous one; 60 is in neither', () => {
    const db = tempDb();
    for (const n of [0, 29, 30, 59, 60]) workout(db, 'oura', n);
    expect(tile(kpiTiles(db, ['oura'], NOW), 'workouts')).toMatchObject({ value: 2, change: 0, against: 'previous' });
  });
});

describe('sections', () => {
  const shape = (sections: KpiSection[]) => sections.map((s) => [s.id, s.label, s.tiles.map((t) => t.id)]);

  test('Latest holds the readings and Last 30 days the totals, in that order', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80, readiness: 70, activity: 75 });
    weigh(db, 'withings', 1, 80_000);
    db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', 'fat', 6, ?, 205, -1)").run(
      noon(1).toISOString(),
    );
    workout(db, 'oura', 1);
    expect(shape(kpiTiles(db, ['oura', 'withings'], NOW))).toEqual([
      ['latest', 'Latest', ['sleepScore', 'readiness', 'activityScore', 'weight', 'bodyFat']],
      ['last30', 'Last 30 days', ['workouts', 'trainingTime']],
    ]);
  });

  test('a section with no tiles is left out', () => {
    const scores = tempDb();
    upsertDailyScores(scores, { source: 'oura', day: day(1), sleep: 80 });
    expect(shape(kpiTiles(scores, ['oura'], NOW))).toEqual([['latest', 'Latest', ['sleepScore']]]);
    const workouts = tempDb();
    workout(workouts, 'tonal', 1);
    expect(shape(kpiTiles(workouts, ['tonal'], NOW))).toEqual([['last30', 'Last 30 days', ['workouts', 'trainingTime']]]);
    expect(kpiTiles(tempDb(), ['oura', 'tonal'], NOW)).toEqual([]);
  });
});

describe('body composition', () => {
  const COMPOSITION = ['bodyFat', 'muscleMass', 'boneMass'];

  test('fat, muscle and bone each get a tile after weight, against their previous reading', () => {
    const db = tempDb();
    weigh(db, 'withings', 0, 80_000);
    measure(db, 6, 0, 205);
    measure(db, 76, 40, 350);
    measure(db, 76, 0, 352);
    measure(db, 88, 0, 31);
    const tiles = kpiTiles(db, ['withings'], NOW);
    expect(tiles[0]?.tiles.map((t) => t.id)).toEqual(['weight', ...COMPOSITION]);
    expect(tile(tiles, 'bodyFat')).toMatchObject({ label: 'Body fat', unit: 'percent', value: 20.5, change: null });
    expect(tile(tiles, 'muscleMass')).toMatchObject({ label: 'Muscle mass', unit: 'kg', value: 35.2, change: 1, changeUnit: 'percent', tone: 'normal' });
    expect(tile(tiles, 'boneMass')).toMatchObject({ label: 'Bone mass', unit: 'kg', value: 3.1, change: null, changeUnit: 'percent', tone: 'normal' });
  });

  test('body fat changes in percentage points, and a decrease is good', () => {
    const db = tempDb();
    measure(db, 6, 35, 210);
    measure(db, 6, 5, 205);
    expect(tile(kpiTiles(db, ['withings'], NOW), 'bodyFat')).toMatchObject({
      value: 20.5,
      change: -0.5,
      changeUnit: 'points',
      tone: 'inverted',
    });
  });

  test('a scale that reports only weight, or Withings not connected, gives no composition tiles', () => {
    const weightOnly = tempDb();
    weigh(weightOnly, 'withings', 0, 80_000);
    expect(all(kpiTiles(weightOnly, ['withings'], NOW)).map((t) => t.id)).toEqual(['weight']);
    const disconnected = tempDb();
    weigh(disconnected, 'withings', 0, 80_000);
    measure(disconnected, 6, 0, 205);
    measure(disconnected, 76, 0, 352);
    measure(disconnected, 88, 0, 31);
    expect(kpiTiles(disconnected, ['oura', 'tonal', 'peloton'], NOW)).toEqual([]);
  });
});

describe('scores', () => {
  test('a score shows its newest day, and its change is against its 30-day average', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(3), readiness: 84 });
    upsertDailyScores(db, { source: 'oura', day: day(0), readiness: 68 });
    // The previous window plays no part in a score's change.
    upsertDailyScores(db, { source: 'oura', day: day(35), readiness: 20 });
    // Newest 68 against a mean of 76.
    expect(tile(kpiTiles(db, ['oura'], NOW), 'readiness')).toMatchObject({ value: 68, change: -11, against: 'average' });
  });
});

describe('winner and tag', () => {
  function sleepBoth(db: Database) {
    upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80 });
    upsertDailyScores(db, { source: 'oura', day: day(2), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
  }

  test('ranking Withings first makes it the value and the tag', () => {
    const db = tempDb();
    sleepBoth(db);
    writeSettings(db, { measureSources: { sleepScore: ['withings'] } });
    expect(tile(kpiTiles(db, ['withings', 'oura'], NOW), 'sleepScore')).toMatchObject({
      value: 70,
      source: { id: 'withings', label: 'Withings' },
    });
  });

  test('a top-ranked source with nothing in the window falls through to the next', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(40), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
    expect(tile(kpiTiles(db, ['withings', 'oura'], NOW), 'sleepScore')).toMatchObject({
      value: 70,
      source: { id: 'withings' },
    });
  });
});

describe('a dash, not zero', () => {
  test('a connected source with only old data gives no value and no change', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(100), readiness: 70 });
    workout(db, 'oura', 100);
    const tiles = kpiTiles(db, ['oura'], NOW);
    for (const id of ['readiness', 'workouts', 'trainingTime']) {
      expect(tile(tiles, id)).toMatchObject({ value: null, change: null, source: null });
    }
  });
});

describe('change', () => {
  test('a whole percent against the same source\'s previous window; weight alone is neutral', () => {
    const db = tempDb();
    weigh(db, 'withings', 35, 80_000);
    weigh(db, 'withings', 20, 78_000);
    weigh(db, 'withings', 5, 76_000);
    upsertDailyScores(db, { source: 'oura', day: day(5), sleep: 66 });
    upsertDailyScores(db, { source: 'oura', day: day(35), sleep: 60 });
    const tiles = kpiTiles(db, ['withings', 'oura'], NOW);
    // The newest reading in each window: 76 against 80.
    expect(tile(tiles, 'weight')).toMatchObject({ value: 76, change: -5, tone: 'neutral', against: 'previous' });
    // A lone reading is its own 30-day average.
    expect(tile(tiles, 'sleepScore')).toMatchObject({ value: 66, change: 0, tone: 'normal', against: 'average' });
  });

  test('an empty previous window gives no change', () => {
    const db = tempDb();
    weigh(db, 'withings', 5, 76_000);
    expect(tile(kpiTiles(db, ['withings'], NOW), 'weight')).toMatchObject({ value: 76, change: null });
  });
});

describe('workouts', () => {
  test('a session two connected sources recorded counts once; disconnected sources count nothing', () => {
    const db = tempDb();
    workout(db, 'oura', 3, 1800);
    workout(db, 'tonal', 3, 1800);
    workout(db, 'oura', 4, 1200);
    workout(db, 'tonal', 40, 3600);
    workout(db, 'peloton', 5, 1800);
    const tiles = kpiTiles(db, ['oura', 'tonal'], NOW);
    expect(tile(tiles, 'workouts')).toMatchObject({ value: 2, change: 100, source: null });
    expect(tile(tiles, 'trainingTime')).toMatchObject({ value: 3000, change: -17, source: null });
  });

  test('an unticked kind leaves the count, training time and volume; a vendor score stays; ticking brings it back', () => {
    const db = tempDb();
    workout(db, 'oura', 3, 1800, { kind: 'running' });
    workout(db, 'oura', 4, 1200); // walking
    workout(db, 'tonal', 3, 3000, { kind: 'Upper Push', workoutType: 'strength', volumeKg: 5000 });
    workout(db, 'tonal', 5, 2400, { kind: 'Legs', workoutType: 'strength', volumeKg: 3000 });
    upsertDailyScores(db, { source: 'oura', day: day(1), readiness: 80 });
    const figures = () => {
      const tiles = kpiTiles(db, ['oura', 'tonal'], NOW);
      return ['workouts', 'trainingTime', 'volume', 'readiness'].map((id) => tile(tiles, id)?.value);
    };
    expect(figures()).toEqual([4, 8400, 8000, 80]);
    writeSettings(db, { excludedKinds: ['walking', 'legs'] });
    expect(figures()).toEqual([2, 4800, 5000, 80]);
    writeSettings(db, { excludedKinds: [] });
    expect(figures()).toEqual([4, 8400, 8000, 80]);
  });

  test('workout tiles split their value by source once two sources have workouts in the window; one source has no split', () => {
    const db = tempDb();
    workout(db, 'tonal', 3, 3600);
    workout(db, 'peloton', 4, 1800);
    workout(db, 'peloton', 5, 1800);
    // Before the window: no part for Oura.
    workout(db, 'oura', 40, 1800);
    const tiles = kpiTiles(db, ['oura', 'tonal', 'peloton'], NOW);
    const tonal = { id: 'tonal', label: 'Tonal' } as const;
    const peloton = { id: 'peloton', label: 'Peloton' } as const;
    expect(tile(tiles, 'workouts')).toMatchObject({
      value: 3,
      parts: [
        { source: tonal, value: 1 },
        { source: peloton, value: 2 },
      ],
    });
    expect(tile(tiles, 'trainingTime')?.parts).toEqual([
      { source: tonal, value: 3600 },
      { source: peloton, value: 3600 },
    ]);
    expect(tile(kpiTiles(db, ['oura', 'tonal'], NOW), 'workouts')?.parts).toEqual([]);
    upsertDailyScores(db, { source: 'oura', day: day(1), readiness: 80 });
    expect(tile(kpiTiles(db, ['oura', 'tonal', 'peloton'], NOW), 'readiness')?.parts).toEqual([]);
  });

  test('records without a duration count as workouts but give no training time', () => {
    const db = tempDb();
    workout(db, 'oura', 3, null);
    const tiles = kpiTiles(db, ['oura'], NOW);
    expect(tile(tiles, 'workouts')?.value).toBe(1);
    expect(tile(tiles, 'trainingTime')).toBeUndefined();
  });
});

test('percentChange is whole percent, and null with nothing to compare or a zero baseline', () => {
  expect(percentChange(110, 100)).toBe(10);
  expect(percentChange(487.4, 470)).toBe(4);
  expect(percentChange(90, 100)).toBe(-10);
  expect(percentChange(null, 100)).toBeNull();
  expect(percentChange(100, null)).toBeNull();
  expect(percentChange(100, 0)).toBeNull();
});

test('changeBetween in percentage points is one decimal, never -0, and null with a side missing', () => {
  expect(changeBetween(20.5, 21, 'points')).toBe(-0.5);
  expect(changeBetween(20.02, 20.04, 'points')).toBe(0);
  expect(changeBetween(1, 0, 'points')).toBe(1);
  expect(changeBetween(null, 21, 'points')).toBeNull();
  expect(changeBetween(20.5, null, 'points')).toBeNull();
});
