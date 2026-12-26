import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, upsertMovement, upsertRaw } from '../db';
import { HIGH_EFFORT_PCT } from './effort-zones';
import { tonalSection } from './tonal-workout';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-tonal-workout-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const LB = 2.20462262;
/** kg as Tonal's pounds. */
const lb = (kg: number) => kg * LB;

/** One set with one of every measure, under the names tonal.ts reads. */
const RICH_SET = {
  movementId: 'mv-bench',
  weight: lb(40),
  repCount: 8,
  targetReps: 10,
  oneRepMax: lb(60),
  isWarmUp: true,
  mode: 'Eccentric',
  effort: 85,
  repsInReserve: 2,
  rangeOfMotion: 0.94,
  avgPower: 210.5,
  work: 300,
  consistency: 91,
};
/** Only what toneget's sample confirms: movement, weight, reps and one-rep max. */
const bare = (movementId: string, weightKg: number, reps: number, oneRepMaxKg: number) => ({
  movementId,
  weight: lb(weightKg),
  repCount: reps,
  oneRepMax: lb(oneRepMaxKg),
});

function activity(
  db: Database,
  id: string,
  opts: { workoutId?: string | null; begin: string; volumeKg?: number | null; sets?: Record<string, unknown>[] },
) {
  upsertRaw(db, {
    source: 'tonal',
    kind: 'workout_activity',
    vendorId: id,
    payload: {
      id,
      workoutId: opts.workoutId === undefined ? 'wk-1' : opts.workoutId,
      beginTime: opts.begin,
      totalDuration: 2700,
      ...(opts.volumeKg === null ? {} : { totalVolume: lb(opts.volumeKg ?? 1000) }),
      workoutSetActivity: opts.sets ?? [bare('mv-bench', 50, 10, 60)],
    },
    fetchedAt: new Date(),
  });
}

const TONAL = ['tonal'] as const;
const noId = () => null;

describe("a Tonal workout's sheet part", () => {
  test('a workout with every measure: every column, each exercise with its sets, best weight, one-rep max, rows and totals', () => {
    const db = tempDb();
    upsertMovement(db, { source: 'tonal', vendorId: 'mv-bench', name: 'Bench Press', muscleGroups: [], equipment: null });
    activity(db, 'a1', {
      begin: '2026-06-14T17:00:00Z',
      volumeKg: 1000,
      sets: [RICH_SET, bare('mv-bench', 50, 10, 58), bare('mv-row', 30, 12, 40), { weight: lb(20), repCount: 5 }],
    });
    const s = tonalSection(db, TONAL, 'a1', noId);
    expect(s?.columns).toEqual([
      'warmUp',
      'weight',
      'reps',
      'volume',
      'oneRepMax',
      'mode',
      'effortPct',
      'repsInReserve',
      'rangeOfMotion',
      'power',
      'work',
      'consistency',
    ]);
    // A set with no movement is not an exercise's set, and counts nowhere.
    expect(s?.tiles).toEqual({ durationS: 2700, volumeKg: expect.closeTo(1000, 6), work: 300, sets: 3, reps: 30, exercises: 2 });
    const [bench, row] = s?.exercises ?? [];
    expect(bench).toMatchObject({ movementId: 'mv-bench', name: 'Bench Press', sets: 2, bestWeightKg: expect.closeTo(50, 6), oneRepMaxKg: expect.closeTo(60, 6) });
    expect(bench?.rows[0]).toEqual({
      warmUp: true,
      weightKg: expect.closeTo(40, 6),
      reps: 8,
      targetReps: 10,
      volumeKg: expect.closeTo(320, 6),
      oneRepMaxKg: expect.closeTo(60, 6),
      mode: 'Eccentric',
      effortPct: 85,
      repsInReserve: 2,
      rangeOfMotion: 0.94,
      power: 210.5,
      work: 300,
      consistency: 91,
    });
    expect(bench?.rows[0]?.effortPct).toBeGreaterThanOrEqual(HIGH_EFFORT_PCT);
    // The second set lacks the extra measures: null cells, never 0.
    expect(bench?.rows[1]).toMatchObject({ warmUp: null, targetReps: null, mode: null, effortPct: null, work: null, power: null });
    expect(bench?.totals).toEqual({ reps: 18, volumeKg: expect.closeTo(820, 6), work: 300 });
    // A movement with no movement record has no name; the screen names it by id.
    expect(row).toMatchObject({ movementId: 'mv-row', name: null, sets: 1, totals: { reps: 12, volumeKg: expect.closeTo(360, 6), work: null } });
  });

  test('a workout with only movement, weight, reps and one-rep max: exactly those columns, and no zeros for the rest', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-14T17:00:00Z', sets: [bare('mv-bench', 50, 10, 60), bare('mv-bench', 55, 8, 62)] });
    const s = tonalSection(db, TONAL, 'a1', noId);
    expect(s?.columns).toEqual(['weight', 'reps', 'volume', 'oneRepMax']);
    expect(s?.tiles.work).toBeNull();
    expect(s?.exercises[0]?.totals).toEqual({ reps: 18, volumeKg: expect.closeTo(940, 6), work: null });
    for (const r of s?.exercises[0]?.rows ?? []) {
      expect([r.warmUp, r.targetReps, r.mode, r.effortPct, r.repsInReserve, r.rangeOfMotion, r.power, r.work, r.consistency]).toEqual(
        Array(9).fill(null),
      );
    }
  });

  test('how many times, and the change since the last time of the same workout', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-01T17:00:00Z', volumeKg: 900 });
    activity(db, 'a2', { begin: '2026-06-07T17:00:00Z', volumeKg: 1000 });
    activity(db, 'other', { begin: '2026-06-10T17:00:00Z', workoutId: 'wk-2', volumeKg: 5000 });
    activity(db, 'a3', { begin: '2026-06-14T17:00:00Z', volumeKg: 1100 });
    const ids: Record<string, string> = { a2: 'oura:merged-a2' };
    const third = tonalSection(db, TONAL, 'a3', (v) => ids[v] ?? null);
    expect(third?.times).toEqual({ n: 3, of: 3 });
    expect(third?.last).toEqual({
      id: 'oura:merged-a2',
      day: localDate(new Date('2026-06-07T17:00:00Z')),
      volumeChangeKg: expect.closeTo(100, 6),
      volumeChangePct: expect.closeTo(10, 6),
    });
    expect(tonalSection(db, TONAL, 'a2', noId)?.last?.volumeChangeKg).toBeCloseTo(100, 6);
    // The first time: counted, nothing to compare with.
    const first = tonalSection(db, TONAL, 'a1', noId);
    expect(first?.times).toEqual({ n: 1, of: 3 });
    expect(first?.last).toBeNull();
    expect(tonalSection(db, TONAL, 'other', noId)).toMatchObject({ times: { n: 1, of: 1 }, last: null });
  });

  test('a missing volume gives a comparison with no change; a workout Tonal names no workout for is never compared', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-01T17:00:00Z', volumeKg: null });
    activity(db, 'a2', { begin: '2026-06-07T17:00:00Z', volumeKg: 1000 });
    activity(db, 'n1', { begin: '2026-06-02T17:00:00Z', workoutId: null });
    activity(db, 'n2', { begin: '2026-06-03T17:00:00Z', workoutId: null });
    expect(tonalSection(db, TONAL, 'a2', noId)?.last).toMatchObject({ volumeChangeKg: null, volumeChangePct: null });
    expect(tonalSection(db, TONAL, 'n2', noId)).toMatchObject({ times: null, last: null });
  });

  test('nothing without Tonal connected, or for an activity Tonal has not stored', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-14T17:00:00Z' });
    expect(tonalSection(db, [], 'a1', noId)).toBeNull();
    expect(tonalSection(db, ['oura', 'peloton'], 'a1', noId)).toBeNull();
    expect(tonalSection(db, TONAL, 'nope', noId)).toBeNull();
  });
});
