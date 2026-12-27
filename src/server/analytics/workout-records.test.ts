import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';
import { WARM_UP_KEY } from '../workout-types';
import { connectedWorkoutTypes, connectedWorkouts, countedWorkouts, mergedWorkoutList, mergedWorkouts, workoutKinds } from './workout-records';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-workout-records-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workout(db: Database, source: SourceId, vendorId: string, kind: string, extra: Partial<WorkoutSummary> = {}) {
  upsertWorkoutSummary(db, {
    source,
    vendorId,
    startedAt: '2026-06-14T10:00:00.000Z',
    endedAt: '2026-06-14T10:30:00.000Z',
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
    hrSeries: null,
    intensity: null,
    ...extra,
  });
}

/** `${source}:${vendorId}` of every row a relation gives (a merged workout's id), with its excluded flag. */
function rows(db: Database, r: { sql: string; params: string[] }) {
  return db
    .query<{ id: string; excluded: number }, string[]>(
      `SELECT source || ':' || vendor_id AS id, excluded FROM ${r.sql} w ORDER BY id`,
    )
    .all(...r.params)
    .map((x) => [x.id, x.excluded]);
}

/** 30 minutes from `h` hours after 10:00 UTC on 14 June 2026. */
const hour = (h: number) => ({
  startedAt: new Date(Date.parse('2026-06-14T10:00:00.000Z') + h * 3_600_000).toISOString(),
  endedAt: new Date(Date.parse('2026-06-14T10:30:00.000Z') + h * 3_600_000).toISOString(),
});

/** Four records, each a session of its own. */
function fixture() {
  const db = tempDb();
  workout(db, 'oura', 'a', 'Walking');
  workout(db, 'oura', 'b', 'running', hour(1));
  workout(db, 'peloton', 'c', 'walking', hour(2));
  workout(db, 'tonal', 'd', 'Strength', { workoutType: 'strength' });
  return db;
}

describe('connectedWorkouts and countedWorkouts', () => {
  test('nothing excluded: every connected workout counts, unconnected sources give nothing', () => {
    const db = fixture();
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton']))).toEqual([
      ['oura:a', 0],
      ['oura:b', 0],
      ['peloton:c', 0],
    ]);
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton']))).toHaveLength(3);
  });

  test("'Walking' and 'walking' are one key: both excluded, both listed, back once ticked again", () => {
    const db = fixture();
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton', 'tonal']))).toEqual([
      ['oura:a', 1],
      ['oura:b', 0],
      ['peloton:c', 1],
      ['tonal:d', 0],
    ]);
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton', 'tonal']))).toEqual([
      ['oura:b', 0],
      ['tonal:d', 0],
    ]);
    writeSettings(db, { excludedKinds: [] });
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton', 'tonal']))).toHaveLength(4);
  });

  test('a kind seen for the first time counts', () => {
    const db = fixture();
    writeSettings(db, { excludedKinds: ['walking'] });
    workout(db, 'oura', 'e', 'Yoga', hour(3));
    expect(workoutKinds(db, ['oura']).map((k) => k.key)).toContain('yoga');
    expect(rows(db, countedWorkouts(db, ['oura']))).toEqual([
      ['oura:b', 0],
      ['oura:e', 0],
    ]);
  });
});

describe('merged workouts', () => {
  /** A Peloton walk and the Oura walk recorded during it, each with heart rate; only Peloton's has output. */
  function session() {
    const db = tempDb();
    workout(db, 'oura', 'o', 'Walking', { avgHr: 120, durationS: 1790, effort: 70 });
    workout(db, 'peloton', 'p', 'walking', { avgHr: 130, output: 200, name: '30 min Walk' });
    return db;
  }
  const merged = (db: Database, connected: SourceId[] = ['oura', 'peloton']) => {
    const r = countedWorkouts(db, connected);
    return db
      .query<Record<string, unknown>, string[]>(
        `SELECT id, source, name, members, avg_hr, avg_hr_source, duration_s, output, output_source, effort, effort_source
         FROM ${r.sql} w`,
      )
      .all(...r.params);
  };

  test('one row, led by Peloton, each measure from its best-ranked member; both source records kept', () => {
    const db = session();
    expect(merged(db)).toEqual([
      {
        id: 'oura:o',
        source: 'peloton',
        name: '30 min Walk',
        members: expect.any(String),
        avg_hr: 120,
        avg_hr_source: 'oura',
        duration_s: 1800,
        output: 200,
        output_source: 'peloton',
        effort: 70,
        effort_source: 'oura',
      },
    ]);
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton']))).toHaveLength(2);
    // With one source connected, its record is a workout of its own, as stored.
    expect(merged(db, ['peloton'])).toEqual([
      expect.objectContaining({ id: 'peloton:p', avg_hr: 130, avg_hr_source: 'peloton', effort: null, effort_source: null }),
    ]);
  });

  test('a ranking changed in Settings changes the merged values at once, with no sync', () => {
    const db = session();
    writeSettings(db, { measureSources: { heartRate: ['peloton', 'oura'], duration: ['oura', 'peloton'] } });
    expect(merged(db)).toEqual([
      expect.objectContaining({ id: 'oura:o', source: 'peloton', avg_hr: 130, avg_hr_source: 'peloton', duration_s: 1790 }),
    ]);
    writeSettings(db, { measureSources: { workoutName: ['oura', 'peloton'] } });
    expect(merged(db)).toEqual([expect.objectContaining({ id: 'oura:o', source: 'oura', name: null, duration_s: 1800 })]);
  });

  test("unticking the lead's kind excludes the merged workout; History's relation still lists it, marked", () => {
    const db = session();
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(merged(db)).toEqual([]);
    expect(rows(db, mergedWorkouts(db, ['oura', 'peloton']))).toEqual([['peloton:p', 1]]);
  });
});

describe('workoutKinds', () => {
  test("one entry per key across the connected sources only, labelled by its first spelling in Title Case, keyed as stored, sorted", () => {
    const db = fixture();
    expect(workoutKinds(db, ['oura', 'peloton'])).toEqual([
      { key: 'running', label: 'Running' },
      { key: 'walking', label: 'Walking' },
    ]);
    expect(workoutKinds(db, ['tonal'])).toEqual([{ key: 'strength', label: 'Strength' }]);
    expect(workoutKinds(db, [])).toEqual([]);
  });
});

describe('warm-ups and cool-downs', () => {
  /** The fixture plus a Peloton warm-up ride at its own hour. */
  function withWarmUp() {
    const db = fixture();
    workout(db, 'peloton', 'w', 'cycling', { ...hour(4), workoutType: 'warmup', name: '5 min Warm Up Ride' });
    return db;
  }
  const all: SourceId[] = ['oura', 'peloton', 'tonal'];
  const flagOf = (db: Database) => rows(db, connectedWorkouts(db, all)).find(([id]) => id === 'peloton:w')?.[1];

  test('are one Workout types entry, labelled Warm-up & cool-down', () => {
    expect(workoutKinds(withWarmUp(), all)).toEqual([
      { key: 'running', label: 'Running' },
      { key: 'strength', label: 'Strength' },
      { key: 'walking', label: 'Walking' },
      { key: 'warmupcooldown', label: 'Warm-up & cool-down' },
    ]);
  });

  test('count nowhere with no saved choice, nor beside an unticked kind saved before; once ticked they count', () => {
    const db = withWarmUp();
    expect(flagOf(db)).toBe(1);
    expect(rows(db, countedWorkouts(db, all)).map(([id]) => id)).not.toContain('peloton:w');
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(flagOf(db)).toBe(1);
    writeSettings(db, { countedKinds: [WARM_UP_KEY] });
    expect(flagOf(db)).toBe(0);
    expect(rows(db, countedWorkouts(db, all)).map(([id]) => id)).toContain('peloton:w');
  });
});

describe('the minimum workout length', () => {
  test('comes from Settings: a 2 minute record is gone at the default 3, and back at 0', () => {
    const db = fixture();
    workout(db, 'oura', 'short', 'running', {
      startedAt: '2026-06-14T18:00:00.000Z',
      endedAt: '2026-06-14T18:02:00.000Z',
    });
    const ids = () => mergedWorkoutList(db, ['oura']).map((w) => w.id);
    expect(ids()).toEqual(['oura:a', 'oura:b']);
    writeSettings(db, { minWorkoutMinutes: 0 });
    expect(ids()).toEqual(['oura:a', 'oura:b', 'oura:short']);
  });
});

describe('connectedWorkoutTypes', () => {
  test('the types of the connected sources only, in WORKOUT_TYPES order, unticked kinds included', () => {
    const db = fixture();
    workout(db, 'oura', 'e', 'Meditation', { workoutType: 'other' });
    expect(connectedWorkoutTypes(db, ['oura', 'peloton', 'tonal'])).toEqual(['strength', 'cardio', 'other']);
    expect(connectedWorkoutTypes(db, ['peloton'])).toEqual(['cardio']);
    expect(connectedWorkoutTypes(db, ['withings'])).toEqual([]);
    expect(connectedWorkoutTypes(db, [])).toEqual([]);
    writeSettings(db, { excludedKinds: ['walking', 'strength'] });
    expect(connectedWorkoutTypes(db, ['peloton', 'tonal'])).toEqual(['strength', 'cardio']);
  });
});

// The one place that decides which workouts count, and how they merge: no other analytics module
// reads the records or the person's manual merges and splits.
test('only workout-records.ts reads workout_summaries and workout_placements among the analytics', () => {
  const offenders = readdirSync(import.meta.dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'workout-records.ts')
    .filter((f) => /\b(FROM|JOIN)\s+workout_(summaries|placements)\b/.test(readFileSync(join(import.meta.dir, f), 'utf8')));
  expect(offenders).toEqual([]);
});
