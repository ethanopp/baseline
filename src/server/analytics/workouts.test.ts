import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, upsertWorkoutSummary } from '../db';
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

  // Every combination of the sources that exist, including none.
  const IDS = SOURCES.map((s) => s.id);
  const COMBOS = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);
  test.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))(
    'connected %s: lists only the connected sources',
    (_, connected) => {
      const db = tempDb();
      IDS.forEach((id, n) => workout(db, id, n));
      const { workouts, more } = workoutHistory(db, connected, NOW, all);
      expect(workouts.map((w) => w.source)).toEqual(IDS.filter((id) => connected.includes(id)));
      expect(more).toBe(false);
    },
  );
});

describe('parseHistoryQuery', () => {
  test('a type is one of the workout types; absent or empty is all', () => {
    expect(parseHistoryQuery({})).toEqual({ ok: true, type: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: '' })).toEqual({ ok: true, type: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'cardio' })).toEqual({ ok: true, type: 'cardio', limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'yoga' })).toEqual({ ok: false, error: 'Unknown workout type: yoga' });
  });

  test('pages is a positive whole number of pages, at most HISTORY_MAX_PAGES', () => {
    expect(parseHistoryQuery({ pages: '2' })).toMatchObject({ ok: true, limit: 2 * HISTORY_PAGE });
    expect(parseHistoryQuery({ pages: '999999' })).toMatchObject({ ok: true, limit: HISTORY_MAX_PAGES * HISTORY_PAGE });
    for (const pages of ['0', '-5', '2.5', 'ten']) expect(parseHistoryQuery({ pages }).ok).toBe(false);
  });
});
