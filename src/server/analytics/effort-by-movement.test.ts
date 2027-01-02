import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, openDb, upsertMovement, upsertRaw } from '../db';
import { tonalAdapter } from '../sources/tonal';
import { effortByMovement } from './effort-by-movement';
import {
  AT_THE_LIMIT_SHARE,
  EASY_MIN_RIR,
  EFFORT_WINDOW_DAYS,
  effortTag,
  OPTIMAL_MIN_RIR,
  ROOM_TO_PUSH_SHARE,
  hasRoomToPush,
  zoneOf,
} from './effort-zones';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-effort-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date(2026, 5, 30, 18, 0);
const TODAY = '2026-06-30';
const TONAL = ['tonal'] as const;

/** A set as Tonal stores it, under the names tonal.ts reads. */
const set = (movementId: string, repsInReserve: number | null, extra: Record<string, unknown> = {}) => ({
  movementId,
  avgWeight: 50,
  repCount: 10,
  warmUp: false,
  ...(repsInReserve === null ? {} : { repsInReserve }),
  ...extra,
});
/** A warm-up set, flagged as Tonal does (`warmUp` true). */
const warmUp = (movementId: string, repsInReserve: number) => set(movementId, repsInReserve, { warmUp: true });

/** One stored activity starting at noon, server-local, `daysAgo` days before today. */
function activity(db: Database, id: string, daysAgo: number, sets: Record<string, unknown>[]) {
  const [y, m, d] = addDays(TODAY, -daysAgo).split('-').map(Number) as [number, number, number];
  upsertRaw(db, {
    source: 'tonal',
    kind: 'workout_activity',
    vendorId: id,
    payload: { id, workoutId: 'wk-1', beginTime: new Date(y, m - 1, d, 12).toISOString(), totalDuration: 2700, workoutSetActivity: sets },
    fetchedAt: new Date(),
  });
  // Its common record too, through which tonalActivities reads it.
  tonalAdapter.normalize?.(db);
}

const rows = (db: Database) => effortByMovement(db, TONAL, NOW)?.movements ?? [];

describe('effort zones', () => {
  test('the boundaries: at the easy cutoff is easy, just under it optimal, at the optimal cutoff optimal, under it max', () => {
    expect(zoneOf(EASY_MIN_RIR)).toBe('easy');
    expect(zoneOf(EASY_MIN_RIR - 0.01)).toBe('optimal');
    expect(zoneOf(OPTIMAL_MIN_RIR)).toBe('optimal');
    expect(zoneOf(OPTIMAL_MIN_RIR - 0.01)).toBe('max');
    expect(zoneOf(0)).toBe('max');
    expect(zoneOf(-1)).toBe('max');
  });

  test('room to push from exactly the share of easy sets, not just below it, and never with no sets', () => {
    const sets = 100;
    const atShare = Math.round(ROOM_TO_PUSH_SHARE * sets);
    expect(hasRoomToPush(atShare, sets)).toBe(true);
    expect(hasRoomToPush(atShare - 1, sets)).toBe(false);
    expect(hasRoomToPush(0, 0)).toBe(false);
  });

  test('at the limit from exactly the share of max sets, not just below it; room to push wins when both hold; on target with no sets', () => {
    const sets = 100;
    const atLimit = Math.round(AT_THE_LIMIT_SHARE * sets);
    const room = Math.round(ROOM_TO_PUSH_SHARE * sets);
    expect(effortTag(0, atLimit, sets)).toBe('at-the-limit');
    expect(effortTag(0, atLimit - 1, sets)).toBe('on-target');
    expect(effortTag(room, 0, sets)).toBe('room-to-push');
    expect(effortTag(room - 1, 0, sets)).toBe('on-target');
    expect(effortTag(3, 2, 5)).toBe('room-to-push');
    expect(effortTag(0, 0, 0)).toBe('on-target');
  });
});

describe('effort by movement', () => {
  test('each movement with its sessions, sets and sets per zone, the boundaries counted through the reader', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-bench', name: 'Bench Press', muscleGroups: [], equipment: null });
    activity(db, 'a1', 3, [
      set('mv-bench', EASY_MIN_RIR),
      set('mv-bench', EASY_MIN_RIR - 0.01),
      set('mv-bench', OPTIMAL_MIN_RIR),
    ]);
    activity(db, 'a2', 1, [set('mv-bench', OPTIMAL_MIN_RIR - 0.01), set('mv-bench', 0)]);
    expect(effortByMovement(db, TONAL, NOW)).toEqual({
      since: addDays(TODAY, -(EFFORT_WINDOW_DAYS - 1)),
      movements: [
        { id: 'mv-bench', name: 'Bench Press', sessions: 2, sets: 5, easy: 1, optimal: 2, max: 2, tag: 'at-the-limit' },
      ],
    });
  });

  test('a region keeps the movements whose first listed muscle is in it, else null; one with no muscles shows under every region only', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-squat', name: 'Squat', muscleGroups: ['Quads', 'Glutes'], equipment: null });
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-pulldown', name: 'Pulldown', muscleGroups: ['Lats', 'Biceps'], equipment: null });
    activity(db, 'a1', 2, [set('mv-squat', 0), set('mv-pulldown', 0), set('mv-pulldown', 0), set('mv-mystery', 0)]);
    const ids = (region: string | null) => effortByMovement(db, TONAL, NOW, region)?.movements.map((m) => m.id) ?? null;
    expect(ids(null)).toEqual(['mv-pulldown', 'mv-mystery', 'mv-squat']);
    expect(ids('upper')).toEqual(['mv-pulldown']);
    expect(ids('lower')).toEqual(['mv-squat']);
    expect(ids('core')).toBeNull();
  });

  test('sets with no estimate, warm-ups and sets with no movement are left out; a movement with none counted is not listed', () => {
    const db = tempDb();
    activity(db, 'a1', 2, [
      set('mv-bench', EASY_MIN_RIR),
      set('mv-bench', null),
      warmUp('mv-bench', 0),
      warmUp('mv-warm', OPTIMAL_MIN_RIR),
      set('mv-none', null),
      { avgWeight: 50, repCount: 10, warmUp: false, repsInReserve: 0 },
    ]);
    activity(db, 'a2', 1, [set('mv-none', null), warmUp('mv-bench', 0)]);
    expect(rows(db)).toEqual([
      { id: 'mv-bench', name: null, sessions: 1, sets: 1, easy: 1, optimal: 0, max: 0, tag: 'room-to-push' },
    ]);
  });

  test(`a set on day ${EFFORT_WINDOW_DAYS} counts and one the day before it does not`, () => {
    const db = tempDb();
    activity(db, 'in', EFFORT_WINDOW_DAYS - 1, [set('mv-bench', 0)]);
    activity(db, 'out', EFFORT_WINDOW_DAYS, [set('mv-bench', EASY_MIN_RIR), set('mv-old', 0)]);
    expect(rows(db)).toEqual([
      { id: 'mv-bench', name: null, sessions: 1, sets: 1, easy: 0, optimal: 0, max: 1, tag: 'at-the-limit' },
    ]);
  });

  test('each movement carries its tag from its counted sets', () => {
    const db = tempDb();
    const sets = 5;
    const easy = Math.ceil(ROOM_TO_PUSH_SHARE * sets);
    const mix = (id: string, n: number) =>
      Array.from({ length: sets }, (_, i) => set(id, i < n ? EASY_MIN_RIR : OPTIMAL_MIN_RIR));
    const maxed = Array.from({ length: sets }, (_, i) => set('mv-limit', i < Math.ceil(AT_THE_LIMIT_SHARE * sets) ? 0 : OPTIMAL_MIN_RIR));
    activity(db, 'a1', 0, [...mix('mv-push', easy), ...mix('mv-hold', easy - 1), ...maxed]);
    expect(rows(db).map((r) => [r.id, r.tag])).toEqual([
      ['mv-hold', 'on-target'],
      ['mv-limit', 'at-the-limit'],
      ['mv-push', 'room-to-push'],
    ]);
  });

  test('rows: most counted sets first, then by name (else id), then id', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-z', name: 'Arnold Press', muscleGroups: [], equipment: null });
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-y', name: 'Arnold Press', muscleGroups: [], equipment: null });
    activity(db, 'a1', 0, [
      set('mv-b', 0),
      set('mv-z', 0),
      set('mv-y', 0),
      set('mv-most', 0),
      set('mv-most', 0),
    ]);
    expect(rows(db).map((r) => r.id)).toEqual(['mv-most', 'mv-y', 'mv-z', 'mv-b']);
  });

  test('null when there is nothing to show: Tonal not connected, no estimates, only warm-ups, nothing in the window', () => {
    const none = tempDb();
    activity(none, 'a1', 0, [set('mv-bench', null)]);
    expect(effortByMovement(none, TONAL, NOW)).toBeNull();

    const warm = tempDb();
    activity(warm, 'a1', 0, [warmUp('mv-bench', 0)]);
    expect(effortByMovement(warm, TONAL, NOW)).toBeNull();

    const old = tempDb();
    activity(old, 'a1', EFFORT_WINDOW_DAYS, [set('mv-bench', 0)]);
    expect(effortByMovement(old, TONAL, NOW)).toBeNull();

    const db = tempDb();
    activity(db, 'a1', 0, [set('mv-bench', 0)]);
    expect(effortByMovement(db, [], NOW)).toBeNull();
    expect(effortByMovement(db, ['oura', 'peloton', 'withings'], NOW)).toBeNull();
    expect(effortByMovement(tempDb(), TONAL, NOW)).toBeNull();
  });
});
