import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';
import { connectedWorkoutTypes, connectedWorkouts, countedWorkouts, workoutKinds } from './workout-records';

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

/** `${source}:${vendorId}` of every row a relation gives, with its excluded flag. */
function rows(db: Database, r: { sql: string; params: string[] }) {
  return db
    .query<{ id: string; excluded: number }, string[]>(
      `SELECT source || ':' || vendor_id AS id, excluded FROM ${r.sql} w ORDER BY id`,
    )
    .all(...r.params)
    .map((x) => [x.id, x.excluded]);
}

function fixture() {
  const db = tempDb();
  workout(db, 'oura', 'a', 'Walking');
  workout(db, 'oura', 'b', 'running');
  workout(db, 'peloton', 'c', 'walking');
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
    workout(db, 'oura', 'e', 'Yoga');
    expect(workoutKinds(db, ['oura']).map((k) => k.key)).toContain('yoga');
    expect(rows(db, countedWorkouts(db, ['oura']))).toEqual([
      ['oura:b', 0],
      ['oura:e', 0],
    ]);
  });
});

describe('workoutKinds', () => {
  test("one entry per key across the connected sources only, labelled by its first spelling, sorted", () => {
    const db = fixture();
    expect(workoutKinds(db, ['oura', 'peloton'])).toEqual([
      { key: 'running', label: 'running' },
      { key: 'walking', label: 'Walking' },
    ]);
    expect(workoutKinds(db, ['tonal'])).toEqual([{ key: 'strength', label: 'Strength' }]);
    expect(workoutKinds(db, [])).toEqual([]);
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

// The one place that decides which workouts count: no other analytics module reads the table.
test('only workout-records.ts reads workout_summaries among the analytics', () => {
  const offenders = readdirSync(import.meta.dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'workout-records.ts')
    .filter((f) => /\b(FROM|JOIN)\s+workout_summaries\b/.test(readFileSync(join(import.meta.dir, f), 'utf8')));
  expect(offenders).toEqual([]);
});
