import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, replaceStrengthSets, upsertMovement } from '../db';
import { writeSettings } from '../settings';
import { movementList, movementProgress } from './movements';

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
      volumeKg: null,
      reps: 10,
      oneRepMaxKg: s.oneRepMaxKg ?? null,
      durationS: null,
    })),
  );
}

/**
 * bench: Tonal's one-rep max, four workouts over 400 days; a set without one is ignored.
 * A workout's highest set is never its last, so its value is its highest, not its latest. Its
 * highest ever (60 days ago) is above its latest. row: weights only, its latest below an earlier
 * workout. squat: no movement record.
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
  workout(db, 'bench', 200, [{ weightKg: 36, oneRepMaxKg: 52 }, { weightKg: 35, oneRepMaxKg: 50 }]);
  workout(db, 'bench', 60, [{ weightKg: 38, oneRepMaxKg: 65 }]);
  workout(db, 'bench', 10, [{ weightKg: 40, oneRepMaxKg: 60 }, { weightKg: 100, oneRepMaxKg: null }]);
  workout(db, 'row', 20, [{ weightKg: 45 }, { weightKg: 40 }]);
  workout(db, 'row', 5, [{ weightKg: 42 }]);
  workout(db, 'squat', 2, [{ weightKg: 80 }]);
  workout(db, 'curl', 1, [{ weightKg: 20, oneRepMaxKg: 25 }]);
  workout(db, 'deadlift', 90, [{ weightKg: 100 }]);
  workout(db, 'deadlift', 89, [{ weightKg: 110 }]);
  workout(db, 'ghost', 3, [{}]);
  return db;
}

describe('the movement list', () => {
  const none = { change: null, against: 'first' } as const;
  const once = { '30d': none, '90d': none, '1y': none, all: none };

  test('most recently trained first, each with its basis and its value in its latest workout, not its highest ever', () => {
    const list = movementList(fixtures(), ['tonal'], NOW);
    expect(list.map(({ change: _, ...m }) => m)).toEqual([
      { id: 'curl', name: 'Biceps Curl', muscleGroups: ['Biceps'], equipment: null, basis: 'tonal-1rm', currentKg: 25, lastDay: day(1) },
      { id: 'squat', name: null, muscleGroups: [], equipment: null, basis: 'heaviest', currentKg: 80, lastDay: day(2) },
      { id: 'row', name: 'Bent Over Row', muscleGroups: ['Back'], equipment: 'Smart Bar', basis: 'heaviest', currentKg: 42, lastDay: day(5) },
      { id: 'bench', name: 'Bench Press', muscleGroups: ['Chest', 'Triceps'], equipment: 'Smart Handles', basis: 'tonal-1rm', currentKg: 60, lastDay: day(10) },
      { id: 'deadlift', name: 'Deadlift', muscleGroups: ['Hamstrings'], equipment: 'Smart Bar', basis: 'heaviest', currentKg: 110, lastDay: day(89) },
    ]);
  });

  test("each value's change over every range: against the last workout before it, else the first in it; none with no workout in it", () => {
    const change = Object.fromEntries(movementList(fixtures(), ['tonal'], NOW).map((m) => [m.id, m.change]));
    // 60 against 65 (60 days ago), 52 (200 days ago), 45 (400 days ago); all time against the first ever.
    expect(change.bench).toEqual({
      '30d': { change: -8, against: 'start' },
      '90d': { change: 15, against: 'start' },
      '1y': { change: 33, against: 'start' },
      all: { change: 33, against: 'first' },
    });
    // No workout in the last 30 days; 100 the day before the 90-day range began; none before a year.
    expect(change.deadlift).toEqual({
      '30d': { change: null, against: 'start' },
      '90d': { change: 10, against: 'start' },
      '1y': { change: 10, against: 'first' },
      all: { change: 10, against: 'first' },
    });
    // Both workouts in every range: against the first in it.
    expect(change.row?.['30d']).toEqual({ change: -7, against: 'first' });
    // One workout only: nothing to compare.
    expect(change.curl).toEqual(once);
    expect(change.squat).toEqual(once);
  });

  test('the same day sorts by name', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'z', name: 'Arnold Press', muscleGroups: [], equipment: null });
    workout(db, 'b', 1, [{ weightKg: 10 }]);
    workout(db, 'z', 1, [{ weightKg: 10 }]);
    expect(movementList(db, ['tonal'], NOW).map((m) => m.id)).toEqual(['z', 'b']);
  });

  test("a region keeps the movements whose first listed muscle is in it; one with no muscles shows under every region only", () => {
    const ids = (region: string | null) => movementList(fixtures(), ['tonal'], NOW, region).map((m) => m.id);
    // bench is chest then triceps, row back, curl biceps, deadlift hamstrings; squat has no record.
    expect(ids('upper')).toEqual(['curl', 'row', 'bench']);
    expect(ids('lower')).toEqual(['deadlift']);
    expect(ids('core')).toEqual([]);
    expect(ids('bogus')).toEqual(ids(null));
    expect(ids(null)).toContain('squat');
  });

  test("the first name is read with the owner's choices: an ignored one leaves the movement under every region only", () => {
    const db = fixtures();
    writeSettings(db, { muscleNames: { hamstrings: 'calves', biceps: 'ignore' } });
    const ids = (region: string) => movementList(db, ['tonal'], NOW, region).map((m) => m.id);
    expect(ids('lower')).toEqual(['deadlift']);
    expect(ids('upper')).toEqual(['row', 'bench']);
  });

  test('is empty while Tonal is not connected', () => {
    expect(movementList(fixtures(), [], NOW)).toEqual([]);
    expect(movementList(fixtures(), ['oura', 'withings'], NOW)).toEqual([]);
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
      { day: day(60), startedAt: noon(60).toISOString(), valueKg: 65 },
      { day: day(10), startedAt: noon(10).toISOString(), valueKg: 60 },
    ]);
  });

  test("sessions and range over the range's workouts; change from the last workout before it, else the first in it", () => {
    // 60 against 65 (60 days ago), 52 (200 days ago) and 45 (400 days ago): each before its range.
    expect(summary('bench', '30d')).toEqual({ sessions: 1, low: 60, high: 60, change: -5, values: [60] });
    expect(summary('bench', '90d')).toEqual({ sessions: 2, low: 60, high: 65, change: 8, values: [65, 60] });
    expect(summary('bench', '1y')).toEqual({ sessions: 3, low: 52, high: 65, change: 15, values: [52, 65, 60] });
    expect(summary('bench', 'all')).toEqual({ sessions: 4, low: 45, high: 65, change: 15, values: [45, 52, 65, 60] });
  });

  test('the heaviest weight when Tonal gives no one-rep max; the range starts that many days back, today included', () => {
    expect(movementProgress(fixtures(), ['tonal'], 'deadlift', NOW, '90d')?.basis).toBe('heaviest');
    // No workout in the last 30 days: nothing to compare. 110 against 100, the day before the 90-day range began.
    expect(summary('deadlift', '30d')).toEqual({ sessions: 0, low: null, high: null, change: null, values: [] });
    expect(summary('deadlift', '90d')).toEqual({ sessions: 1, low: 110, high: 110, change: 10, values: [110] });
    expect(summary('deadlift', '1y')).toEqual({ sessions: 2, low: 100, high: 110, change: 10, values: [100, 110] });
  });

  test("its change is its list row's, as a weight and its percent: the same direction and figure, and none where the row has none", () => {
    const db = fixtures();
    // Both of row's workouts are in the last 30 days: 42 against the first in it, 45.
    expect(movementProgress(db, ['tonal'], 'row', NOW, '30d')).toMatchObject({ changeKg: -3, changePct: -7 });
    // 110 against 100, the day before the 90-day range began.
    expect(movementProgress(db, ['tonal'], 'deadlift', NOW, '90d')).toMatchObject({ changeKg: 10, changePct: 10 });
    for (const m of movementList(db, ['tonal'], NOW)) {
      for (const range of ['30d', '90d', '1y', 'all'] as const) {
        const p = movementProgress(db, ['tonal'], m.id, NOW, range);
        const kg = p?.changeKg ?? null;
        const pct = m.change[range].change;
        expect([m.id, range, kg === null ? null : Math.sign(kg), p?.changePct ?? null]).toEqual([m.id, range, pct === null ? null : Math.sign(pct), pct]);
      }
    }
  });

  test('a movement with no record has no name; one with no values, no movement or Tonal unconnected gives null', () => {
    expect(movementProgress(fixtures(), ['tonal'], 'squat', NOW, 'all')).toMatchObject({ name: null, basis: 'heaviest', sessions: 1 });
    expect(movementProgress(fixtures(), ['tonal'], 'ghost', NOW, 'all')).toBeNull();
    expect(movementProgress(fixtures(), ['tonal'], 'nope', NOW, 'all')).toBeNull();
    expect(movementProgress(fixtures(), ['oura'], 'bench', NOW, 'all')).toBeNull();
  });
});
