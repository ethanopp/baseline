import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { kpiTiles, type KpiTile } from './overview';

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

function workout(db: Database, source: string, daysAgo: number, durationS: number | null = 1800) {
  const start = noon(daysAgo);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}`,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + (durationS ?? 0) * 1000).toISOString(),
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
  });
}

const tile = (tiles: KpiTile[], id: string) => tiles.find((t) => t.id === id);

describe('windows', () => {
  test('29 days ago is the current window; 30 days ago is the previous one; 60 is in neither', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(0), readiness: 80 });
    upsertDailyScores(db, { source: 'oura', day: day(29), readiness: 60 });
    upsertDailyScores(db, { source: 'oura', day: day(30), readiness: 50 });
    upsertDailyScores(db, { source: 'oura', day: day(59), readiness: 50 });
    upsertDailyScores(db, { source: 'oura', day: day(60), readiness: 1 });
    expect(tile(kpiTiles(db, ['oura'], NOW), 'readiness')).toMatchObject({ value: 70, change: 40 });
  });
});

describe('winner and tag', () => {
  function sleepBoth(db: Database) {
    upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80 });
    upsertDailyScores(db, { source: 'oura', day: day(2), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
  }

  test('Oura wins sleep by default and is named, since Withings reports it too', () => {
    const db = tempDb();
    sleepBoth(db);
    expect(tile(kpiTiles(db, ['withings', 'oura'], NOW), 'sleepScore')).toMatchObject({
      value: 85,
      source: { id: 'oura', label: 'Oura' },
    });
  });

  test('ranking Withings first makes it the value and the tag', () => {
    const db = tempDb();
    sleepBoth(db);
    writeSettings(db, { measureSources: { sleepScore: ['withings'] } });
    expect(tile(kpiTiles(db, ['withings', 'oura'], NOW), 'sleepScore')).toMatchObject({
      value: 70,
      source: { id: 'withings', label: 'Withings' },
    });
  });

  test('with one connected source reporting it, no tag', () => {
    const db = tempDb();
    sleepBoth(db);
    expect(tile(kpiTiles(db, ['withings'], NOW), 'sleepScore')).toMatchObject({ value: 70, source: null });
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
    expect(tile(tiles, 'weight')).toMatchObject({ value: 76, change: -5, neutral: true });
    expect(tile(tiles, 'sleepScore')).toMatchObject({ value: 66, change: 10, neutral: false });
  });

  test('an empty previous window gives no change', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(5), sleep: 66 });
    expect(tile(kpiTiles(db, ['oura'], NOW), 'sleepScore')).toMatchObject({ value: 66, change: null });
  });
});

describe('workouts', () => {
  test('every connected source\'s records count as they are, overlapping or not; disconnected ones do not', () => {
    const db = tempDb();
    workout(db, 'oura', 3, 1800);
    workout(db, 'tonal', 3, 1800);
    workout(db, 'tonal', 40, 3600);
    workout(db, 'peloton', 3, 1800);
    const tiles = kpiTiles(db, ['oura', 'tonal'], NOW);
    expect(tile(tiles, 'workouts')).toMatchObject({ value: 2, change: 100, source: null });
    expect(tile(tiles, 'trainingTime')).toMatchObject({ value: 3600, change: 0, source: null });
  });

  test('records without a duration count as workouts but give no training time', () => {
    const db = tempDb();
    workout(db, 'oura', 3, null);
    const tiles = kpiTiles(db, ['oura'], NOW);
    expect(tile(tiles, 'workouts')?.value).toBe(1);
    expect(tile(tiles, 'trainingTime')).toBeUndefined();
  });
});

test('strength score has no tile while no source stores it', () => {
  const db = tempDb();
  upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80 });
  workout(db, 'tonal', 1);
  expect(kpiTiles(db, ['withings', 'oura', 'tonal', 'peloton'], NOW).map((t) => t.id)).not.toContain('strengthScore');
});
