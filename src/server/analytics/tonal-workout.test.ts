import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, upsertMovement, upsertRaw } from '../db';
import { tonalAdapter } from '../sources/tonal';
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
  avgWeight: lb(40),
  repCount: 8,
  // Tonal's own volume: both cables, so twice average weight × reps.
  totalOnMachineVolume: lb(640),
  prescribedReps: 10,
  oneRepMax: lb(60),
  warmUp: true,
  repsInReserve: 2.5,
  rom: 42.5,
  maxConPower: 210.5,
  totalConcentricWork: 300,
  // Present on real sets, never read.
  weightControlMode: 2,
  inconsistencyScore: 4,
};
/** Movement, weight per cable, reps, one-rep max and Tonal's volume for two cables. */
const bare = (movementId: string, weightKg: number, reps: number, oneRepMaxKg: number) => ({
  movementId,
  avgWeight: lb(weightKg),
  repCount: reps,
  totalOnMachineVolume: lb(2 * weightKg * reps),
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
  // Its common record too, through which tonalActivities reads it.
  tonalAdapter.normalize?.(db);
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
      sets: [RICH_SET, bare('mv-bench', 50, 10, 58), bare('mv-row', 30, 12, 40), { avgWeight: lb(20), repCount: 5 }],
    });
    const s = tonalSection(db, TONAL, 'a1', noId);
    expect(s?.columns).toEqual([
      'warmUp',
      'weight',
      'reps',
      'volume',
      'oneRepMax',
      'repsInReserve',
      'rangeOfMotion',
      'peakPower',
      'work',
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
      // Tonal's figure, not weight × reps (320): weight is per cable.
      volumeKg: expect.closeTo(640, 6),
      oneRepMaxKg: expect.closeTo(60, 6),
      repsInReserve: 2.5,
      rangeOfMotion: 42.5,
      peakPower: 210.5,
      work: 300,
    });
    // The second set lacks the extra measures: null cells, never 0.
    expect(bench?.rows[1]).toMatchObject({ warmUp: null, targetReps: null, repsInReserve: null, rangeOfMotion: null, peakPower: null, work: null });
    expect(bench?.totals).toEqual({ reps: 18, volumeKg: expect.closeTo(1640, 6), work: 300 });
    // A movement with no movement record has no name; the screen names it by id.
    expect(row).toMatchObject({ movementId: 'mv-row', name: null, sets: 1, totals: { reps: 12, volumeKg: expect.closeTo(720, 6), work: null } });
  });

  test('a workout with only movement, weight, reps and one-rep max: exactly those columns, and no zeros for the rest', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-14T17:00:00Z', sets: [bare('mv-bench', 50, 10, 60), bare('mv-bench', 55, 8, 62)] });
    const s = tonalSection(db, TONAL, 'a1', noId);
    expect(s?.columns).toEqual(['weight', 'reps', 'volume', 'oneRepMax']);
    expect(s?.tiles.work).toBeNull();
    expect(s?.exercises[0]?.totals).toEqual({ reps: 18, volumeKg: expect.closeTo(1880, 6), work: null });
    for (const r of s?.exercises[0]?.rows ?? []) {
      expect([r.warmUp, r.targetReps, r.repsInReserve, r.rangeOfMotion, r.peakPower, r.work]).toEqual(Array(6).fill(null));
    }
  });

  test('a workout stored before the field names were corrected reads corrected from its raw record, with no sign-in or sync', () => {
    // Only the stored raw record: no connection row, no adapter sync.
    const db = tempDb();
    activity(db, 'old', {
      begin: '2026-05-01T17:00:00Z',
      sets: [
        {
          ...bare('mv-bench', 40, 8, 50),
          // 1 / 0, as older notes recorded the flag, still read.
          warmUp: 1,
          prescribedReps: 10,
          rom: 0,
          maxConPower: 0,
          totalConcentricWork: 0,
          inconsistencyScore: -1,
          weightControlMode: 3,
          repsInReserve: null,
        },
        { ...bare('mv-bench', 50, 10, 60), warmUp: 0, rom: 40, maxConPower: 180, totalConcentricWork: 250, repsInReserve: 1.5 },
      ],
    });
    const s = tonalSection(db, TONAL, 'old', noId);
    const [a, b] = s?.exercises[0]?.rows ?? [];
    expect(a).toMatchObject({ warmUp: true, targetReps: 10, rangeOfMotion: null, peakPower: null, work: null, repsInReserve: null });
    expect(b).toMatchObject({ warmUp: false, targetReps: null, rangeOfMotion: 40, peakPower: 180, work: 250, repsInReserve: 1.5 });
    expect(s?.columns).toEqual(['warmUp', 'weight', 'reps', 'volume', 'oneRepMax', 'repsInReserve', 'rangeOfMotion', 'peakPower', 'work']);
    for (const r of [a, b]) {
      for (const v of [r?.rangeOfMotion, r?.peakPower, r?.work, r?.repsInReserve]) expect([0, -1]).not.toContain(v as number);
    }
    expect(s?.tiles.work).toBe(250);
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

  test('a session Tonal no longer lists is neither counted nor compared with', () => {
    const db = tempDb();
    activity(db, 'a1', { begin: '2026-06-01T17:00:00Z', volumeKg: 900 });
    activity(db, 'a2', { begin: '2026-06-07T17:00:00Z', volumeKg: 1000 });
    activity(db, 'a3', { begin: '2026-06-14T17:00:00Z', volumeKg: 1100 });
    db.run("INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES ('tonal', 'workout', 'a2', '2026-06-15T00:00:00Z')");
    expect(tonalSection(db, TONAL, 'a3', noId)).toMatchObject({
      times: { n: 2, of: 2 },
      last: { day: localDate(new Date('2026-06-01T17:00:00Z')), volumeChangeKg: expect.closeTo(200, 6) },
    });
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
