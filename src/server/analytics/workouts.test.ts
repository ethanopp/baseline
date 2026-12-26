import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { HISTORY_MAX_PAGES, HISTORY_PAGE, parseHistoryQuery, workoutHistory } from './workouts';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-workouts-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Local noon `n` days before NOW, so the day never depends on the machine's zone. */
const noon = (n: number, hour = 12) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, hour);

function workout(db: Database, source: SourceId, daysAgo: number, extra: Partial<WorkoutSummary> = {}, hour = 12) {
  const start = noon(daysAgo, hour);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}`,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + 1_800_000).toISOString(),
    kind: 'workout',
    workoutType: 'other',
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

const all = { type: null, limit: HISTORY_PAGE };

describe('workoutHistory', () => {
  test('newest first, with the local day and how many days ago', () => {
    const db = tempDb();
    workout(db, 'oura', 10);
    workout(db, 'oura', 0);
    workout(db, 'oura', 1);
    workout(db, 'oura', 0, { vendorId: 'oura-0-late' }, 18);
    const { workouts, more } = workoutHistory(db, ['oura'], NOW, all);
    expect(workouts.map((w) => w.id)).toEqual(['oura:oura-0-late', 'oura:oura-0', 'oura:oura-1', 'oura:oura-10']);
    expect(workouts.map((w) => w.daysAgo)).toEqual([0, 0, 1, 10]);
    expect(workouts.map((w) => w.day)).toEqual([0, 0, 1, 10].map((n) => localDate(noon(n))));
    expect(more).toBe(false);
  });

  test('a page of 20 says there is more; a larger limit shows the rest', () => {
    const db = tempDb();
    for (let n = 0; n < 25; n++) workout(db, 'oura', n);
    const first = workoutHistory(db, ['oura'], NOW, all);
    expect(first.workouts).toHaveLength(20);
    expect(first.more).toBe(true);
    expect(first.workouts.at(-1)?.daysAgo).toBe(19);
    const rest = workoutHistory(db, ['oura'], NOW, { type: null, limit: 40 });
    expect(rest.workouts).toHaveLength(25);
    expect(rest.more).toBe(false);
  });

  test('a type filter lists only workouts of that type, as stored', () => {
    const db = tempDb();
    const types: WorkoutType[] = ['strength', 'cardio', 'other', 'cardio', 'strength', 'cardio'];
    types.forEach((workoutType, n) => workout(db, 'oura', n, { workoutType }));
    for (const type of WORKOUT_TYPES) {
      const { workouts } = workoutHistory(db, ['oura'], NOW, { type, limit: HISTORY_PAGE });
      expect(workouts.map((w) => w.workoutType)).toEqual(types.filter((t) => t === type));
    }
  });

  test('the name falls back to the kind; the history fields come through and nulls stay null', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { name: 'Upper Push', custom: true, program: 'Build', exerciseCount: 8, volumeKg: 5600.5 });
    workout(db, 'tonal', 2, { custom: false, kind: 'strength_training' });
    workout(db, 'tonal', 3);
    const [full, notCustom, bare] = workoutHistory(db, ['tonal'], NOW, all).workouts;
    expect(full).toMatchObject({
      name: 'Upper Push',
      sourceLabel: 'Tonal',
      custom: true,
      program: 'Build',
      exerciseCount: 8,
      volumeKg: 5600.5,
      durationS: 1800,
    });
    expect(notCustom).toMatchObject({ name: 'strength_training', custom: false });
    expect(bare).toMatchObject({ custom: null, program: null, exerciseCount: null, volumeKg: null });
  });

  test('a workout of an unticked kind is still listed, marked excluded, also under its type filter', () => {
    const db = tempDb();
    workout(db, 'oura', 1, { kind: 'running', workoutType: 'cardio' });
    workout(db, 'oura', 2, { kind: 'Walking', workoutType: 'cardio' });
    const marks = (type: WorkoutType | null) =>
      workoutHistory(db, ['oura'], NOW, { type, limit: HISTORY_PAGE }).workouts.map((w) => [w.name, w.excluded]);
    expect(marks(null)).toEqual([
      ['running', false],
      ['Walking', false],
    ]);
    writeSettings(db, { excludedKinds: ['walking'] });
    for (const type of [null, 'cardio'] as const) {
      expect(marks(type)).toEqual([
        ['running', false],
        ['Walking', true],
      ]);
    }
  });

  test('lists only the connected sources, and nothing with none connected', () => {
    const db = tempDb();
    SOURCES.forEach((s, n) => workout(db, s.id, n));
    const connected: SourceId[] = ['oura', 'peloton'];
    expect(workoutHistory(db, connected, NOW, all).workouts.map((w) => w.source)).toEqual(
      SOURCES.map((s) => s.id).filter((id) => connected.includes(id)),
    );
    expect(workoutHistory(db, [], NOW, all)).toEqual({ workouts: [], more: false });
  });
});

describe('parseHistoryQuery', () => {
  test('a type is one of the workout types; absent or empty is all', () => {
    expect(parseHistoryQuery({})).toEqual({ ok: true, type: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: '' })).toEqual({ ok: true, type: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'cardio' })).toEqual({ ok: true, type: 'cardio', limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'yoga' }).ok).toBe(false);
  });

  test('pages is a positive whole number of pages, at most HISTORY_MAX_PAGES', () => {
    expect(parseHistoryQuery({ pages: '2' })).toMatchObject({ ok: true, limit: 2 * HISTORY_PAGE });
    expect(parseHistoryQuery({ pages: '999999' })).toMatchObject({ ok: true, limit: HISTORY_MAX_PAGES * HISTORY_PAGE });
    for (const pages of ['0', '-5', '2.5', 'ten']) expect(parseHistoryQuery({ pages }).ok).toBe(false);
  });
});
