import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, upsertDailyScores } from '../db';
import { writeSettings } from '../settings';
import {
  effectiveOrder,
  latestDaily,
  MEASURES,
  measureSourcesSection,
  parseOrder,
  resolve,
  resolvedDailyValues,
  resolvedWeights,
} from './measures';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-measures-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('registry', () => {
  test('names every measure the item lists, once each', () => {
    const ids: string[] = MEASURES.map((m) => m.id);
    for (const id of ['weight', 'bodyFat', 'muscleMass', 'boneMass', 'sleepScore', 'readiness', 'activityScore', 'heartRate', 'calories']) {
      expect(ids).toContain(id);
    }
    for (const id of ['duration', 'distance', 'output', 'effort', 'volume', 'strengthScore', 'workoutName']) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('effective order', () => {
  test.each([
    ['body signal: the wearable, Oura then Withings', 'sleepScore', ['oura', 'withings', 'tonal', 'peloton']],
    ['heart rate is a body signal too', 'heartRate', ['oura', 'withings', 'tonal', 'peloton']],
    ['training measure: Tonal then Peloton', 'output', ['tonal', 'peloton', 'withings', 'oura']],
    ['workout name: the class taken, Tonal then Peloton', 'workoutName', ['tonal', 'peloton', 'withings', 'oura']],
    ['effort: Oura then Peloton', 'effort', ['oura', 'peloton', 'withings', 'tonal']],
    ['sources in no default follow in SOURCES order', 'weight', ['withings', 'oura', 'tonal', 'peloton']],
  ] as const)('%s', (_, id, order) => {
    expect(effectiveOrder(id, {})).toEqual([...order]);
  });

  test('an override goes first; unknown names and repeats are skipped', () => {
    expect(effectiveOrder('sleepScore', { sleepScore: ['withings'] })).toEqual(['withings', 'oura', 'tonal', 'peloton']);
    expect(effectiveOrder('sleepScore', { sleepScore: ['fitbit', 'withings', 'withings'], nope: ['tonal'] })).toEqual([
      'withings',
      'oura',
      'tonal',
      'peloton',
    ]);
  });
});

describe('resolve', () => {
  const sleep = effectiveOrder('sleepScore', {});

  test('the highest-ranked source with a value wins, and only its value is returned', () => {
    expect(resolve(sleep, { withings: 70, oura: 85 })).toEqual({ source: 'oura', value: 85 });
    expect(resolve(effectiveOrder('sleepScore', { sleepScore: ['withings', 'oura'] }), { withings: 70, oura: 85 })).toEqual(
      { source: 'withings', value: 70 },
    );
  });

  test('a top-ranked source with no value that day falls through to the next', () => {
    expect(resolve(sleep, { oura: null, withings: 70 })).toEqual({ source: 'withings', value: 70 });
    expect(resolve(sleep, { withings: 70 })).toEqual({ source: 'withings', value: 70 });
    expect(resolve(sleep, {})).toBeNull();
  });

  test('zero is a value, not a gap', () => {
    expect(resolve(effectiveOrder('output', {}), { tonal: 0, peloton: 300 })).toEqual({ source: 'tonal', value: 0 });
  });

  test('a stored record from a name that is not a source is never chosen', () => {
    expect(resolve(sleep, { fitbit: 99 })).toBeNull();
  });
});

/** One body_measures weight row, value in grams (unit -3), like Withings sends. */
function weigh(db: Database, source: string, at: string, grams: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, 1, ?, ?, -3)').run(
    source,
    `${source}-${at}`,
    at,
    grams,
  );
}

describe('resolved weights', () => {
  test('with only Withings, every reading newest first, several on one day included, up to the limit', () => {
    const db = tempDb();
    weigh(db, 'withings', '2026-06-01T07:00:00.000Z', 80_000);
    weigh(db, 'withings', '2026-06-01T20:00:00.000Z', 80_500);
    weigh(db, 'withings', '2026-05-31T07:00:00.000Z', 79_900);
    expect(resolvedWeights(db, 30)).toEqual([
      { source: 'withings', measuredAt: '2026-06-01T20:00:00.000Z', kg: 80.5 },
      { source: 'withings', measuredAt: '2026-06-01T07:00:00.000Z', kg: 80 },
      { source: 'withings', measuredAt: '2026-05-31T07:00:00.000Z', kg: 79.9 },
    ]);
    expect(resolvedWeights(db, 1)).toHaveLength(1);
  });

  test('on a day two sources weigh, only the winner\'s readings show; an override flips it', () => {
    const db = tempDb();
    weigh(db, 'withings', '2026-06-01T07:00:00.000Z', 80_000);
    weigh(db, 'oura', '2026-06-01T08:00:00.000Z', 81_000);
    weigh(db, 'oura', '2026-05-31T08:00:00.000Z', 81_200);
    expect(resolvedWeights(db, 30).map((w) => [w.source, w.kg])).toEqual([
      ['withings', 80],
      ['oura', 81.2],
    ]);
    writeSettings(db, { measureSources: { weight: ['oura'] } });
    expect(resolvedWeights(db, 30).map((w) => [w.source, w.kg])).toEqual([
      ['oura', 81],
      ['oura', 81.2],
    ]);
  });
});

/** One body_measures row of a Withings type, value × 10^unit as received. */
function measure(db: Database, source: string, type: number, at: string, value: number, unit: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, ?, ?, ?, ?)').run(
    source,
    `${source}-${type}-${at}`,
    type,
    at,
    value,
    unit,
  );
}

describe('latest daily', () => {
  test('Oura wins sleep by default, an override written with no sync makes it Withings', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: '2026-06-01', sleep: 85, steps: 9000 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-01', sleep: 70, steps: 9100 });
    expect(latestDaily(db).sleepScore).toEqual({ day: '2026-06-01', source: 'oura', value: 85 });
    expect(latestDaily(db).steps).toEqual({ day: '2026-06-01', source: 'oura', value: 9000 });
    writeSettings(db, { measureSources: { sleepScore: ['withings', 'oura'] } });
    expect(latestDaily(db).sleepScore).toEqual({ day: '2026-06-01', source: 'withings', value: 70 });
    expect(latestDaily(db).steps?.source).toBe('oura');
    expect(db.query("SELECT sleep_score FROM daily_scores WHERE source = 'oura'").get()).toEqual({ sleep_score: 85 });
  });

  test('on the latest day the top source has nothing, the next one wins; no data reads as null', () => {
    const db = tempDb();
    expect(latestDaily(db).sleepScore).toBeNull();
    upsertDailyScores(db, { source: 'oura', day: '2026-05-31', sleep: 85 });
    upsertDailyScores(db, { source: 'oura', day: '2026-06-01', readiness: 60 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-01', sleep: 70 });
    expect(latestDaily(db).sleepScore).toEqual({ day: '2026-06-01', source: 'withings', value: 70 });
    expect(latestDaily(db).readiness).toEqual({ day: '2026-06-01', source: 'oura', value: 60 });
  });
});

describe('resolved daily values', () => {
  test('each day keeps the value of the source first in order; a source outside the order never wins', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'withings', day: '2026-06-02', restingHr: 58 });
    upsertDailyScores(db, { source: 'oura', day: '2026-06-01', restingHr: 52 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-01', restingHr: 55 });
    upsertDailyScores(db, { source: 'tonal', day: '2026-06-03', restingHr: 60 });
    expect(resolvedDailyValues(db, 'restingHeartRate', ['oura', 'withings'])).toEqual([
      { day: '2026-06-01', source: 'oura', value: 52 },
      { day: '2026-06-02', source: 'withings', value: 58 },
    ]);
    expect(resolvedDailyValues(db, 'restingHeartRate', ['withings'])).toEqual([
      { day: '2026-06-01', source: 'withings', value: 55 },
      { day: '2026-06-02', source: 'withings', value: 58 },
    ]);
    expect(resolvedDailyValues(db, 'hrv', ['oura', 'withings'])).toEqual([]);
  });
});

describe('measure sources section', () => {
  function both(db: Database) {
    upsertDailyScores(db, { source: 'oura', day: '2026-06-01', sleep: 85, readiness: 60, activity: 70, steps: 9000 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-01', sleep: 70, steps: 9100 });
    weigh(db, 'withings', '2026-06-01T07:00:00.000Z', 80_000);
  }

  test('only Withings: nothing to rank', () => {
    const db = tempDb();
    both(db);
    expect(measureSourcesSection(db, ['withings'])).toEqual([]);
    expect(measureSourcesSection(db, [])).toEqual([]);
  });

  test('Oura and Withings with data: sleep and steps, Oura first; an override reorders them', () => {
    const db = tempDb();
    both(db);
    const pair = [
      { id: 'oura', label: 'Oura' },
      { id: 'withings', label: 'Withings' },
    ] as const;
    expect(measureSourcesSection(db, ['withings', 'oura'])).toEqual([
      { id: 'sleepScore', label: 'Sleep score', sources: [...pair] },
      { id: 'steps', label: 'Steps (daily activity)', sources: [...pair] },
    ]);
    writeSettings(db, { measureSources: { sleepScore: ['withings', 'oura'] } });
    expect(measureSourcesSection(db, ['withings', 'oura'])[0]?.sources.map((s) => s.id)).toEqual(['withings', 'oura']);
  });

  test('a source connected without data for a measure does not make it rankable', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: '2026-06-01', sleep: 85 });
    weigh(db, 'withings', '2026-06-01T07:00:00.000Z', 80_000);
    expect(measureSourcesSection(db, ['withings', 'oura'])).toEqual([]);
  });

  test('two connected sources with muscle mass make it rankable', () => {
    const db = tempDb();
    measure(db, 'withings', 76, '2026-06-01T07:00:00.000Z', 352, -1);
    measure(db, 'oura', 76, '2026-06-01T08:00:00.000Z', 360, -1);
    expect(measureSourcesSection(db, ['withings', 'oura']).map((m) => m.id)).toEqual(['muscleMass']);
  });

  test('parseOrder accepts distinct known sources for a listed measure only', () => {
    const db = tempDb();
    both(db);
    const section = measureSourcesSection(db, ['withings', 'oura']);
    expect(parseOrder(section, 'sleepScore', { order: ['withings', 'oura'] })).toEqual({
      ok: true,
      id: 'sleepScore',
      order: ['withings', 'oura'],
    });
    for (const [id, body] of [
      ['weight', { order: ['withings'] }],
      ['nope', { order: ['oura'] }],
      ['sleepScore', { order: ['fitbit'] }],
      ['sleepScore', { order: ['oura', 'oura'] }],
      ['sleepScore', { order: [] }],
      ['sleepScore', { order: 'oura' }],
      ['sleepScore', null],
    ] as const) {
      expect(parseOrder(section, id, body).ok).toBe(false);
    }
  });
});
