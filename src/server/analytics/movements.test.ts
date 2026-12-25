import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, replaceStrengthSets, upsertMovement } from '../db';
import { DEFAULT_MOVEMENT_RANGE, movementList, movementProgress, parseMovementRange } from './movements';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-movements-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Local noon `n` days before NOW, so the day never depends on the machine's zone. */
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
const day = (n: number) => localDate(noon(n));

type Set = { weightKg?: number | null; oneRepMaxKg?: number | null };
/** One workout `daysAgo` with these sets of one movement. */
function workout(db: Database, movementId: string, daysAgo: number, sets: Set[]) {
  replaceStrengthSets(
    db,
    'tonal',
    `act-${movementId}-${daysAgo}`,
    sets.map((s) => ({
      movementId,
      startedAt: noon(daysAgo).toISOString(),
      weightKg: s.weightKg ?? null,
      reps: 10,
      oneRepMaxKg: s.oneRepMaxKg ?? null,
    })),
  );
}

/**
 * bench: Tonal's one-rep max, four workouts over 400 days; a set without one is ignored.
 * row: weights only, its best tied by a later workout. squat: no movement record.
 * curl: one workout. deadlift: weights at 90 and 89 days ago, on the 90-day edge.
 * ghost: sets with no weight and no one-rep max.
 */
function fixtures(): Database {
  const db = tempDb();
  upsertMovement(db, { source: 'tonal', vendorId: 'bench', name: 'Bench Press', muscleGroups: ['Chest', 'Triceps'], equipment: 'Smart Handles' });
  upsertMovement(db, { source: 'tonal', vendorId: 'row', name: 'Bent Over Row', muscleGroups: ['Back'], equipment: 'Smart Bar' });
  upsertMovement(db, { source: 'tonal', vendorId: 'curl', name: 'Biceps Curl', muscleGroups: ['Biceps'], equipment: null });
  upsertMovement(db, { source: 'tonal', vendorId: 'deadlift', name: 'Deadlift', muscleGroups: ['Hamstrings'], equipment: 'Smart Bar' });
  workout(db, 'bench', 400, [{ weightKg: 30, oneRepMaxKg: 45 }]);
  workout(db, 'bench', 200, [{ weightKg: 35, oneRepMaxKg: 50 }, { weightKg: 36, oneRepMaxKg: 52 }]);
  workout(db, 'bench', 60, [{ weightKg: 38, oneRepMaxKg: 55 }]);
  workout(db, 'bench', 10, [{ weightKg: 40, oneRepMaxKg: 60 }, { weightKg: 100, oneRepMaxKg: null }]);
  workout(db, 'row', 20, [{ weightKg: 40 }, { weightKg: 45 }]);
  workout(db, 'row', 5, [{ weightKg: 45 }]);
  workout(db, 'squat', 2, [{ weightKg: 80 }]);
  workout(db, 'curl', 1, [{ weightKg: 20, oneRepMaxKg: 25 }]);
  workout(db, 'deadlift', 90, [{ weightKg: 100 }]);
  workout(db, 'deadlift', 89, [{ weightKg: 110 }]);
  workout(db, 'ghost', 3, [{}]);
  return db;
}

describe('the movement list', () => {
  test('most recently trained first, each with its basis, best value and the day it was first reached', () => {
    expect(movementList(fixtures(), ['tonal'])).toEqual([
      { id: 'curl', name: 'Biceps Curl', muscleGroups: ['Biceps'], equipment: null, basis: 'tonal-1rm', bestKg: 25, bestDay: day(1), lastDay: day(1) },
      { id: 'squat', name: null, muscleGroups: [], equipment: null, basis: 'heaviest', bestKg: 80, bestDay: day(2), lastDay: day(2) },
      { id: 'row', name: 'Bent Over Row', muscleGroups: ['Back'], equipment: 'Smart Bar', basis: 'heaviest', bestKg: 45, bestDay: day(20), lastDay: day(5) },
      { id: 'bench', name: 'Bench Press', muscleGroups: ['Chest', 'Triceps'], equipment: 'Smart Handles', basis: 'tonal-1rm', bestKg: 60, bestDay: day(10), lastDay: day(10) },
      { id: 'deadlift', name: 'Deadlift', muscleGroups: ['Hamstrings'], equipment: 'Smart Bar', basis: 'heaviest', bestKg: 110, bestDay: day(89), lastDay: day(89) },
    ]);
  });

  test('the same day sorts by name', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'z', name: 'Arnold Press', muscleGroups: [], equipment: null });
    workout(db, 'b', 1, [{ weightKg: 10 }]);
    workout(db, 'z', 1, [{ weightKg: 10 }]);
    expect(movementList(db, ['tonal']).map((m) => m.id)).toEqual(['z', 'b']);
  });

  test('is empty while Tonal is not connected', () => {
    expect(movementList(fixtures(), [])).toEqual([]);
    expect(movementList(fixtures(), ['oura', 'withings'])).toEqual([]);
  });
});

describe('a movement over a range', () => {
  const summary = (id: string, range: '30d' | '90d' | '1y' | 'all') => {
    const p = movementProgress(fixtures(), ['tonal'], id, NOW, range);
    return p && { sessions: p.sessions, low: p.lowKg, high: p.highKg, change: p.changeKg, values: p.points.map((x) => x.valueKg) };
  };

  test("Tonal's one-rep max, one value per workout, oldest first", () => {
    const p = movementProgress(fixtures(), ['tonal'], 'bench', NOW, '1y');
    expect(p).toMatchObject({ id: 'bench', name: 'Bench Press', basis: 'tonal-1rm', range: '1y' });
    expect(p?.points).toEqual([
      { day: day(200), startedAt: noon(200).toISOString(), valueKg: 52 },
      { day: day(60), startedAt: noon(60).toISOString(), valueKg: 55 },
      { day: day(10), startedAt: noon(10).toISOString(), valueKg: 60 },
    ]);
  });

  test('sessions, range and change for each range', () => {
    expect(summary('bench', '30d')).toEqual({ sessions: 1, low: 60, high: 60, change: null, values: [60] });
    expect(summary('bench', '90d')).toEqual({ sessions: 2, low: 55, high: 60, change: 5, values: [55, 60] });
    expect(summary('bench', '1y')).toEqual({ sessions: 3, low: 52, high: 60, change: 8, values: [52, 55, 60] });
    expect(summary('bench', 'all')).toEqual({ sessions: 4, low: 45, high: 60, change: 15, values: [45, 52, 55, 60] });
  });

  test('the heaviest weight when Tonal gives no one-rep max; the range starts that many days back, today included', () => {
    expect(movementProgress(fixtures(), ['tonal'], 'deadlift', NOW, '90d')?.basis).toBe('heaviest');
    expect(summary('deadlift', '30d')).toEqual({ sessions: 0, low: null, high: null, change: null, values: [] });
    expect(summary('deadlift', '90d')).toEqual({ sessions: 1, low: 110, high: 110, change: null, values: [110] });
    expect(summary('deadlift', '1y')).toEqual({ sessions: 2, low: 100, high: 110, change: 10, values: [100, 110] });
  });

  test('a movement with no record has no name; one with no values, no movement or Tonal unconnected gives null', () => {
    expect(movementProgress(fixtures(), ['tonal'], 'squat', NOW, 'all')).toMatchObject({ name: null, basis: 'heaviest', sessions: 1 });
    expect(movementProgress(fixtures(), ['tonal'], 'ghost', NOW, 'all')).toBeNull();
    expect(movementProgress(fixtures(), ['tonal'], 'nope', NOW, 'all')).toBeNull();
    expect(movementProgress(fixtures(), ['oura'], 'bench', NOW, 'all')).toBeNull();
  });
});

test('the range query: a known id, the default when absent, an error otherwise', () => {
  expect(parseMovementRange(undefined)).toEqual({ ok: true, range: DEFAULT_MOVEMENT_RANGE });
  expect(parseMovementRange('90d')).toEqual({ ok: true, range: '90d' });
  expect(parseMovementRange('2y')).toEqual({ ok: false, error: 'Unknown range: 2y' });
});

test('writing a workout again replaces its sets, leaving none behind', () => {
  const db = tempDb();
  workout(db, 'bench', 1, [{ weightKg: 10 }, { weightKg: 20 }]);
  workout(db, 'bench', 1, [{ weightKg: 15 }]);
  expect(db.query('SELECT position, weight_kg FROM strength_sets').all()).toEqual([{ position: 0, weight_kg: 15 }]);
});
