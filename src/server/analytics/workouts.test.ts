import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, placeWorkouts, upsertRaw, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { cardioEffort, cardioPage } from './cardio';
import { EFFORT } from './cardio-effort';
import { NOW as SESSIONS_NOW, seedMergeSessions } from './merge.fixture';
import { DEFAULT_RANGE, type RangeId, RANGES } from './ranges';
import type { TonalSection } from './tonal-workout';
import { mergedWorkoutList } from './workout-records';
import {
  HISTORY_MAX_PAGES,
  HISTORY_PAGE,
  mergeWorkoutsByHand,
  parseHistoryQuery,
  splitWorkout,
  workoutDetail,
  workoutHistory,
} from './workouts';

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

const all = { type: null, source: null, range: 'all' as const, limit: HISTORY_PAGE };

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
    const rest = workoutHistory(db, ['oura'], NOW, { type: null, source: null, range: 'all', limit: 40 });
    expect(rest.workouts).toHaveLength(25);
    expect(rest.more).toBe(false);
  });

  test('a range starts at local midnight on its first day; all time lists everything', () => {
    // Each in its own database, as two records this close would merge.
    const listed = (start: Date, range: RangeId) => {
      const db = tempDb();
      workout(db, 'oura', 0, { startedAt: start.toISOString(), endedAt: new Date(start.getTime() + 1_800_000).toISOString() });
      return workoutHistory(db, ['oura'], NOW, { ...all, range }).workouts.length === 1;
    };
    for (const { id, days } of RANGES) {
      const midnight = noon((days ?? 1000) - 1, 0);
      const before = new Date(midnight.getTime() - 1);
      expect([id, listed(midnight, id), listed(before, id), listed(before, 'all')]).toEqual([id, true, days === null, true]);
    }
  });

  test("pages count only the range's workouts", () => {
    const db = tempDb();
    for (let n = 0; n < 45; n++) workout(db, 'oura', n);
    const month = (limit: number) => workoutHistory(db, ['oura'], NOW, { ...all, range: '30d', limit });
    expect([month(20).workouts.length, month(20).more]).toEqual([20, true]);
    expect([month(40).workouts.length, month(40).more, month(40).workouts.at(-1)?.daysAgo]).toEqual([30, false, 29]);
  });

  test('a range combines with the type and the source, and every source stays offered', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { workoutType: 'strength' });
    workout(db, 'peloton', 2, { workoutType: 'cardio' });
    workout(db, 'peloton', 3, { workoutType: 'strength' });
    workout(db, 'peloton', 50, { workoutType: 'cardio' });
    const month = (db: Database) => workoutHistory(db, ['tonal', 'peloton'], NOW, { type: 'cardio', source: 'peloton', range: '30d', limit: HISTORY_PAGE });
    expect(month(db).workouts.map((w) => w.id)).toEqual(['peloton:peloton-2']);
    const old = tempDb();
    workout(old, 'tonal', 100);
    workout(old, 'peloton', 101);
    expect(month(old)).toMatchObject({ workouts: [], more: false, sources: [{ id: 'tonal' }, { id: 'peloton' }] });
  });

  test('a type filter lists only workouts of that type, as stored', () => {
    const db = tempDb();
    const types: WorkoutType[] = ['strength', 'cardio', 'other', 'cardio', 'strength', 'cardio'];
    types.forEach((workoutType, n) => workout(db, 'oura', n, { workoutType }));
    for (const type of WORKOUT_TYPES) {
      const { workouts } = workoutHistory(db, ['oura'], NOW, { type, source: null, range: 'all', limit: HISTORY_PAGE });
      expect(workouts.map((w) => w.workoutType)).toEqual(types.filter((t) => t === type));
    }
  });

  test('the name falls back to the kind as a label; the history fields come through and nulls stay null', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { name: 'Upper Push', custom: true, program: 'Build', exerciseCount: 8, volumeKg: 5600.5 });
    workout(db, 'tonal', 2, { custom: false, kind: 'strength_training' });
    workout(db, 'tonal', 3);
    const [full, notCustom, bare] = workoutHistory(db, ['tonal'], NOW, all).workouts;
    expect(full).toMatchObject({
      name: 'Upper Push',
      sources: [{ id: 'tonal', label: 'Tonal' }],
      custom: true,
      program: 'Build',
      exerciseCount: 8,
      volumeKg: 5600.5,
      durationS: 1800,
    });
    expect(notCustom).toMatchObject({ name: 'Strength Training', kind: 'Strength Training', custom: false });
    expect(bare).toMatchObject({ custom: null, program: null, exerciseCount: null, volumeKg: null });
  });

  test('a row carries the distance and average heart rate merging resolved, and null for one no source has or reports as 0', () => {
    const db = tempDb();
    workout(db, 'oura', 1, { workoutType: 'cardio', distanceM: 7200, avgHr: 142 });
    workout(db, 'tonal', 2);
    workout(db, 'oura', 3, { workoutType: 'cardio', distanceM: 5000 });
    workout(db, 'peloton', 4, { workoutType: 'cardio', distanceM: 0, avgHr: 0 });
    const [both, neither, distanceOnly, zeros] = workoutHistory(db, ['oura', 'tonal', 'peloton'], NOW, all).workouts;
    expect(both).toMatchObject({ distanceM: 7200, avgHr: 142 });
    expect(neither).toMatchObject({ distanceM: null, avgHr: null });
    expect(distanceOnly).toMatchObject({ distanceM: 5000, avgHr: null });
    expect(zeros).toMatchObject({ distanceM: null, avgHr: null });
  });

  test("a merged workout's row has each figure from the member that supplied it, the same as its sheet", () => {
    const db = tempDb();
    workout(db, 'peloton', 1, { workoutType: 'cardio', distanceM: 8000 });
    workout(db, 'oura', 1, { workoutType: 'cardio', avgHr: 139 });
    const [row] = workoutHistory(db, ['oura', 'peloton'], NOW, all).workouts;
    expect(row).toMatchObject({ distanceM: 8000, avgHr: 139 });
    const used = Object.fromEntries((workoutDetail(db, ['oura', 'peloton'], row?.id ?? '')?.merge?.used ?? []).map((u) => [u.measure, u.value]));
    expect(used).toMatchObject({ distance: row?.distanceM, heartRate: row?.avgHr });
  });

  test("a source's 0 heart rate loses to another source's real one though ranked first, on the row and the sheet alike", () => {
    const db = tempDb();
    workout(db, 'peloton', 1, { workoutType: 'cardio', avgHr: 0 });
    workout(db, 'oura', 1, { workoutType: 'cardio', avgHr: 148 });
    writeSettings(db, { measureSources: { heartRate: ['peloton', 'oura'] } });
    const [row] = workoutHistory(db, ['oura', 'peloton'], NOW, all).workouts;
    expect(row).toMatchObject({ avgHr: 148 });
    const merge = workoutDetail(db, ['oura', 'peloton'], row?.id ?? '')?.merge;
    expect(merge?.used.find((u) => u.measure === 'heartRate')).toMatchObject({ value: 148, sourceLabel: 'Oura' });
    expect(merge?.members.map((m) => [m.source, m.figures.avg_hr])).toEqual([
      ['oura', 148],
      ['peloton', null],
    ]);
  });

  test("a lone source's 0 heart rate and distance are no figures on the sheet, as on the row", () => {
    const db = tempDb();
    workout(db, 'peloton', 1, { workoutType: 'cardio', distanceM: 0, avgHr: 0 });
    workout(db, 'oura', 3, { workoutType: 'cardio' });
    const used = Object.fromEntries(
      (workoutDetail(db, ['oura', 'peloton'], 'peloton:peloton-1')?.merge?.used ?? []).map((u) => [u.measure, u.value]),
    );
    expect(used).toMatchObject({ heartRate: null, distance: null });
  });

  test('a workout of an unticked kind is still listed, marked excluded, also under its type filter', () => {
    const db = tempDb();
    workout(db, 'oura', 1, { kind: 'running', workoutType: 'cardio' });
    workout(db, 'oura', 2, { kind: 'Walking', workoutType: 'cardio' });
    const marks = (type: WorkoutType | null) =>
      workoutHistory(db, ['oura'], NOW, { type, source: null, range: 'all', limit: HISTORY_PAGE }).workouts.map((w) => [w.name, w.excluded]);
    expect(marks(null)).toEqual([
      ['Running', false],
      ['Walking', false],
    ]);
    writeSettings(db, { excludedKinds: ['walking'] });
    for (const type of [null, 'cardio'] as const) {
      expect(marks(type)).toEqual([
        ['Running', false],
        ['Walking', true],
      ]);
    }
  });

  test('sources mix by date; a source filter lists only that source, and the sources that record workouts are offered', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { name: 'Full Body', workoutType: 'strength', kind: 'Strength training' });
    workout(db, 'peloton', 2, { name: '30 min Climb Ride', kind: 'cycling', workoutType: 'cardio', output: 312.5 });
    workout(db, 'tonal', 3, { workoutType: 'strength' });
    const connected: SourceId[] = ['oura', 'tonal', 'peloton'];
    const history = workoutHistory(db, connected, NOW, all);
    expect(history.workouts.map((w) => [w.sources[0]?.label, w.name, w.kind, w.output])).toEqual([
      ['Tonal', 'Full Body', 'Strength Training', null],
      ['Peloton', '30 min Climb Ride', 'Cycling', 312.5],
      ['Tonal', 'Workout', 'Workout', null],
    ]);
    // Oura is connected but has recorded no workout, so it is no filter.
    expect(history.sources).toEqual([
      { id: 'tonal', label: 'Tonal' },
      { id: 'peloton', label: 'Peloton' },
    ]);
    const only = (source: SourceId, type: WorkoutType | null = null) =>
      workoutHistory(db, connected, NOW, { type, source, range: 'all', limit: HISTORY_PAGE }).workouts.map((w) => w.id);
    expect(only('peloton')).toEqual(['peloton:peloton-2']);
    expect(only('tonal')).toEqual(['tonal:tonal-1', 'tonal:tonal-3']);
    expect(only('tonal', 'cardio')).toEqual([]);
    expect(only('oura')).toEqual([]);
  });

  test('lists only the connected sources, and nothing with none connected', () => {
    const db = tempDb();
    SOURCES.forEach((s, n) => workout(db, s.id, n));
    const connected: SourceId[] = ['oura', 'peloton'];
    expect(workoutHistory(db, connected, NOW, all).workouts.map((w) => w.source)).toEqual(
      SOURCES.map((s) => s.id).filter((id) => connected.includes(id)),
    );
    expect(workoutHistory(db, [], NOW, all)).toEqual({ workouts: [], more: false, sources: [] });
  });
});

describe("a workout's sheet, split and merge", () => {
  const ALL: SourceId[] = SOURCES.map((s) => s.id);

  test("a merged workout lists its sources and each source's own figures", () => {
    const db = tempDb();
    seedMergeSessions(db);
    const detail = workoutDetail(db, ALL, 'oura:s1');
    expect(detail).toMatchObject({
      id: 'oura:s1',
      workoutType: 'cardio',
      merge: {
        sources: [
          { id: 'oura', label: 'Oura' },
          { id: 'peloton', label: 'Peloton' },
        ],
        canSplit: true,
      },
    });
    expect(detail?.merge?.members).toEqual([
      expect.objectContaining({ source: 'oura', sourceLabel: 'Oura', imported: false, figures: expect.objectContaining({ avg_hr: 148, effort: null, output: null }) }),
      expect.objectContaining({ source: 'peloton', sourceLabel: 'Peloton', imported: false, figures: expect.objectContaining({ avg_hr: 150, effort: 50, output: 300 }) }),
    ]);
    // Peloton's imported copy of Oura's yardwork is marked so.
    expect(workoutDetail(db, ALL, 'oura:s3')?.merge?.members.map((m) => [m.source, m.imported])).toEqual([
      ['oura', false],
      ['peloton', true],
    ]);
    // A workout of one record has nothing to split.
    expect(workoutDetail(db, ALL, 'oura:s4')?.merge?.canSplit).toBe(false);
    expect(workoutDetail(db, ALL, 'oura:nope')).toBeNull();
  });

  test('each measure marks the value used with its source, and follows a rank change', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const used = () => Object.fromEntries((workoutDetail(db, ALL, 'oura:s1')?.merge?.used ?? []).map((u) => [u.measure, [u.value, u.sourceLabel]]));
    expect(used()).toEqual({
      heartRate: [148, 'Oura'],
      calories: [null, null],
      duration: [1800, 'Peloton'],
      distance: [null, null],
      output: [300, 'Peloton'],
    });
    writeSettings(db, { measureSources: { heartRate: ['peloton'] } });
    expect(used()).toMatchObject({ heartRate: [150, 'Peloton'] });
  });

  test("its effort is Baseline's score, as the cardio effort chart's, not Peloton's stored one", () => {
    const db = tempDb();
    seedMergeSessions(db);
    const effort = (id: string) => workoutDetail(db, ALL, id)?.effort;
    // A lift without heart rate is estimated from its 45 minutes.
    expect(effort('tonal:s2')).toEqual({ value: EFFORT.strengthEstimate.perMinute * 45 + EFFORT.strengthEstimate.plus, estimated: true });
    // The run has no samples, so Peloton's stored 50 does not score it: it is estimated as a 30-minute
    // run with no Oura intensity (moderate). A workout of another type is not scored.
    expect(effort('oura:s1')).toEqual({ value: EFFORT.cardioEstimate.running.moderate, estimated: true });
    expect(effort('oura:s3')).toBeNull();
  });

  test("a cardio workout without heart rate is estimated from Oura's intensity, as on the cardio effort chart", () => {
    const db = tempDb();
    const connected: SourceId[] = ['oura', 'peloton'];
    workout(db, 'oura', 1, { workoutType: 'cardio', kind: 'walking', intensity: 'easy', durationS: 3600 });
    // A Peloton workout on another day, so workouts can merge and the walk has a sheet.
    workout(db, 'peloton', 20);
    const effort = workoutDetail(db, connected, 'oura:oura-1')?.effort;
    // A 60-minute easy walk: 11 × (60 ÷ 30) ^ 0.77.
    expect(effort?.estimated).toBe(true);
    expect(effort?.value).toBeCloseTo(EFFORT.cardioEstimate.walking.easy * 2 ** EFFORT.cardioEstimate.power, 10);
    const week = cardioEffort(db, connected, NOW)?.weeks.find((w) => w.workouts.some((x) => x.id === 'oura:oura-1'));
    expect(week?.effort).toBe(effort?.value);
  });

  test("a workout without heart rate takes Oura's all-day samples over its time for its effort and zones", () => {
    const db = tempDb();
    seedMergeSessions(db);
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    const run = workoutDetail(db, ALL, 'oura:s1');
    const start = Date.parse(mergedWorkoutList(db, ALL).find((w) => w.id === 'oura:s1')?.started_at ?? '');
    // A made-up sample every 5 s over the run's 30 minutes, at HRR 0.7 against resting 60 and max 200.
    const samples = Array.from({ length: 360 }, (_, i) => ({ bpm: 158, timestamp: new Date(start + i * 5000).toISOString() }));
    upsertRaw(db, { source: 'oura', kind: 'heartrate_day', vendorId: new Date(start).toISOString().slice(0, 10), payload: samples, fetchedAt: NOW });
    expect(run).toMatchObject({ effort: { value: EFFORT.cardioEstimate.running.moderate, estimated: true }, zones: null });
    const filled = workoutDetail(db, ALL, 'oura:s1');
    // 158 of 200 bpm is zone 3 (140–159 bpm).
    expect(filled?.zones?.zones?.map((z) => z.seconds)).toEqual([0, 0, 0, 1800, 0, 0]);
    expect(filled?.effort?.estimated).toBe(false);
    expect(filled?.effort?.value).toBeCloseTo(EFFORT.scale * (30 * (0.7 - EFFORT.floor) * Math.exp(EFFORT.growth * 0.7)) ** EFFORT.power, 6);
  });

  test('it may be merged only with workouts of other sources starting within the window, nearest first', () => {
    const db = tempDb();
    seedMergeSessions(db);
    // A Tonal workout 13 hours after Peloton's 17:30 walk is outside the 12-hour window.
    const far = new Date(2026, 5, 14, 6, 30);
    workout(db, 'tonal', 0, { vendorId: 'far', startedAt: far.toISOString(), endedAt: new Date(far.getTime() + 1_800_000).toISOString() });
    const ids = (id: string) => workoutDetail(db, ALL, id)?.merge?.candidates.map((c) => c.id);
    // Oura's walk: only Peloton's walk right after it; every other workout that day has Oura in it.
    expect(ids('oura:s4')).toEqual(['peloton:s5']);
    // Peloton's walk: Oura's walk, then the Tonal-and-Oura lift at 11:00; never a workout Peloton recorded.
    expect(ids('peloton:s5')).toEqual(['oura:s4', 'tonal:s2']);
    // The sheet and its candidates name a workout with no title by its activity's label.
    const walk = workoutDetail(db, ALL, 'peloton:s5');
    expect(walk?.name).toBe('Walking');
    expect(walk?.merge?.candidates.map((c) => c.name)).toEqual(['Walking', 'Strength Training']);
  });

  test('two workouts sharing a source are refused; nothing is ever deleted from the records', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const records = () => db.query('SELECT * FROM workout_summaries ORDER BY source, vendor_id').all();
    const stored = records();
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s1', 'oura:s4')).toEqual({
      ok: false,
      status: 400,
      error: 'Only workouts from different sources can be merged',
    });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'oura:s4').ok).toBe(false);
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'oura:nope')).toMatchObject({ ok: false, status: 404 });
    expect(splitWorkout(db, ALL, 'oura:s4')).toMatchObject({ ok: false, status: 400 });
    expect(splitWorkout(db, ALL, 'oura:s1')).toEqual({ ok: true });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'peloton:s5')).toEqual({ ok: true });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s1', 'peloton:s1')).toEqual({ ok: true });
    expect(records()).toEqual(stored);
  });
});

describe("History's source labels", () => {
  const ALL: SourceId[] = SOURCES.map((s) => s.id);
  const labels = (db: Database, id: string, now = SESSIONS_NOW) =>
    workoutHistory(db, ALL, now, all).workouts.find((w) => w.id === id)?.sources.map((s) => s.label);

  test('two originals: the main source first, then the other with what it supplied; re-ranking changes them', () => {
    const db = tempDb();
    seedMergeSessions(db);
    // Peloton names the run (Workout name ranks Tonal, Peloton); Oura's heart rate wins (Heart rate ranks Oura first).
    expect(workoutHistory(db, ALL, SESSIONS_NOW, all).workouts.find((w) => w.id === 'oura:s1')?.sources).toEqual([
      { id: 'peloton', label: 'Peloton' },
      { id: 'oura', label: 'Oura: heart rate' },
    ]);
    writeSettings(db, { measureSources: { heartRate: ['peloton'] } });
    expect(labels(db, 'oura:s1')).toEqual(['Peloton', 'Oura']);
    writeSettings(db, { measureSources: { workoutName: ['oura'] } });
    expect(labels(db, 'oura:s1')).toEqual(['Oura', 'Peloton: duration, output, effort']);
  });

  test('a copy that supplied a figure is labelled a copy, with what it supplied', () => {
    const db = tempDb();
    workout(db, 'oura', 1, { avgHr: 140 });
    workout(db, 'peloton', 1, { imported: true, calories: 250, avgHr: 141 });
    expect(labels(db, 'oura:oura-1', NOW)).toEqual(['Oura', 'Peloton copy: calories']);
  });

  test('a copy that supplied nothing is labelled a copy alone', () => {
    const db = tempDb();
    seedMergeSessions(db);
    expect(labels(db, 'oura:s3')).toEqual(['Oura', 'Peloton copy']);
  });

  test('one source supplying several measures lists each once', () => {
    const db = tempDb();
    workout(db, 'peloton', 1, { output: 300 });
    workout(db, 'oura', 1, { avgHr: 140, maxHr: 170, calories: 300 });
    expect(labels(db, 'oura:oura-1', NOW)).toEqual(['Peloton', 'Oura: heart rate, calories']);
  });

  test('a single source is one label; a lone imported record reads as a copy', () => {
    const db = tempDb();
    workout(db, 'tonal', 1);
    workout(db, 'peloton', 3, { imported: true });
    expect(labels(db, 'tonal:tonal-1', NOW)).toEqual(['Tonal']);
    expect(labels(db, 'peloton:peloton-3', NOW)).toEqual(['Peloton copy']);
  });
});

/** A Tonal workout as a sync leaves it: its raw activity and its common record, `daysAgo` at noon. */
function tonalWorkout(db: Database, vendorId: string, daysAgo: number, hour = 12) {
  const start = noon(daysAgo, hour);
  workout(db, 'tonal', daysAgo, { vendorId, kind: 'Strength training', workoutType: 'strength' }, hour);
  upsertRaw(db, {
    source: 'tonal',
    kind: 'workout_activity',
    vendorId,
    payload: {
      id: vendorId,
      workoutId: 'wk-1',
      beginTime: start.toISOString(),
      totalDuration: 1800,
      totalVolume: 2204.62262,
      workoutSetActivity: [{ movementId: 'mv-bench', avgWeight: 110.231131, repCount: 10, totalOnMachineVolume: 2204.62262, oneRepMax: 132.277357 }],
    },
    fetchedAt: NOW,
  });
}

/** Every combination of the sources, none included. */
const COMBOS: SourceId[][] = SOURCES.reduce<SourceId[][]>((acc, s) => [...acc, ...acc.map((c) => [...c, s.id])], [[]]);

describe('which workouts have a sheet', () => {
  test.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
    const db = tempDb();
    workout(db, 'oura', 3);
    workout(db, 'peloton', 2);
    tonalWorkout(db, 't1', 1);
    const merging = connected.filter((s) => s !== 'withings').length >= 2;
    const history = workoutHistory(db, connected, NOW, all).workouts;
    expect(history.map((w) => w.source).sort()).toEqual(connected.filter((s) => s !== 'withings').sort());
    for (const w of history) {
      const detail = workoutDetail(db, connected, w.id);
      // A Tonal or Peloton workout opens with its source alone or with others; any other (here without heart rate) only when workouts can merge.
      expect(w.opens).toBe(w.source === 'tonal' || w.source === 'peloton' || merging);
      expect(detail !== null).toBe(w.opens);
      if (!detail) continue;
      expect(detail.merge !== null).toBe(merging);
      expect(detail.sections.map((x): string => x.kind)).toEqual(w.source === 'oura' ? [] : [w.source]);
    }
    if (!connected.includes('tonal')) expect(workoutDetail(db, connected, 'tonal:t1')).toBeNull();
    if (!connected.includes('peloton')) expect(workoutDetail(db, connected, 'peloton:peloton-2')).toBeNull();
  });

  test('a Tonal workout merged with Oura has both the merge details and the Tonal part', () => {
    const db = tempDb();
    tonalWorkout(db, 't1', 1);
    workout(db, 'oura', 1, { vendorId: 'o1', kind: 'strengthTraining', workoutType: 'strength' }, 11);
    placeWorkouts(db, [[{ source: 'tonal', vendorId: 't1' }, { source: 'oura', vendorId: 'o1' }]]);
    const detail = workoutDetail(db, ['oura', 'tonal'], 'oura:o1');
    expect(detail?.merge?.sources.map((x) => x.id)).toEqual(['oura', 'tonal']);
    expect(detail?.merge?.canSplit).toBe(true);
    expect(detail?.sections).toHaveLength(1);
    expect(detail?.sections[0]).toMatchObject({ kind: 'tonal', columns: ['weight', 'reps', 'volume', 'oneRepMax'] });
  });

  test("the last time's link names the merged workout holding it, here led by Oura's record", () => {
    const db = tempDb();
    tonalWorkout(db, 'prev', 8);
    // Oura's record starts first, so it leads the merged workout and names it.
    workout(db, 'oura', 8, { vendorId: 'o-prev' }, 11);
    placeWorkouts(db, [[{ source: 'tonal', vendorId: 'prev' }, { source: 'oura', vendorId: 'o-prev' }]]);
    tonalWorkout(db, 'now', 1);
    const detail = workoutDetail(db, ['oura', 'tonal'], 'tonal:now')?.sections.find((x): x is TonalSection => x.kind === 'tonal');
    expect(detail?.last).toMatchObject({ id: 'oura:o-prev', day: localDate(noon(8)), volumeChangeKg: 0 });
    expect(detail?.times).toEqual({ n: 2, of: 2 });
  });
});

describe("a workout's heart rate zones", () => {
  /** A made-up sample a minute over a workout's 30 minutes. */
  const steady = (bpm: number) => Array.from({ length: 30 }, (_, i): [number, number] => [i * 60, bpm]);
  const seconds = (db: Database, connected: SourceId[], id: string) =>
    workoutDetail(db, connected, id)?.zones?.zones?.map((z) => z.seconds);

  test('with Oura alone a cardio workout with samples has a sheet, for its zones; one without samples or of another type has none', () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    workout(db, 'oura', 1, { workoutType: 'cardio', hrSeries: steady(160) });
    workout(db, 'oura', 2, { workoutType: 'cardio', avgHr: 140 });
    workout(db, 'oura', 3, { workoutType: 'cardio', hrSeries: [] });
    workout(db, 'oura', 4, { workoutType: 'strength', hrSeries: steady(160) });
    const history = workoutHistory(db, ['oura'], NOW, all).workouts;
    expect(history.map((w) => w.opens)).toEqual([true, false, false, false]);
    for (const w of history) expect(workoutDetail(db, ['oura'], w.id) !== null).toBe(w.opens);
    expect(workoutDetail(db, ['oura'], 'oura:oura-1')).toMatchObject({ merge: null, sections: [], zones: { noHeartRateS: 0, totalS: 1800 } });
    expect(seconds(db, ['oura'], 'oura:oura-1')).toEqual([0, 0, 0, 0, 1800, 0]);
  });

  test("a ride two sources recorded has one zones figure, from the member whose samples cover most of it, equal to the Cardio page's card", () => {
    const db = tempDb();
    const connected: SourceId[] = ['oura', 'peloton'];
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    workout(db, 'peloton', 1, { workoutType: 'cardio', kind: 'cycling', avgHr: 180, hrSeries: steady(180) });
    // Twenty of its thirty minutes covered: Oura ranks first for heart rate, but Peloton covers more.
    workout(db, 'oura', 1, { workoutType: 'cardio', kind: 'cycling', avgHr: 160, hrSeries: steady(160).slice(0, 20) });
    const zones = workoutDetail(db, connected, 'oura:oura-1')?.zones;
    expect(zones).toMatchObject({ noHeartRateS: 0, totalS: 1800 });
    expect(zones?.zones?.map((z) => z.seconds)).toEqual([0, 0, 0, 0, 0, 1800]);
    expect(zones).toEqual(cardioPage(db, connected, NOW).heartRateZones['30d']);
  });

  test('a strength workout has none; without a max heart rate a cardio workout has the figure without zones', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { workoutType: 'strength', hrSeries: steady(160) });
    workout(db, 'peloton', 2, { workoutType: 'cardio', hrSeries: steady(160) });
    const connected: SourceId[] = ['tonal', 'peloton'];
    expect(workoutDetail(db, connected, 'peloton:peloton-2')?.zones).toMatchObject({ zones: null });
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 200 } });
    const lift = workoutDetail(db, connected, 'tonal:tonal-1');
    expect(lift?.effort?.estimated).toBe(false);
    expect(lift?.zones).toBeNull();
  });
});

describe("a Peloton workout's part of the sheet", () => {
  /** A stored performance graph with these metrics, four samples each, every 5 seconds. */
  const storeGraph = (db: Database, vendorId: string, slugs: string[]) =>
    upsertRaw(db, {
      source: 'peloton',
      kind: 'performance_graph',
      vendorId,
      payload: { seconds_since_pedaling_start: [0, 5, 10, 15], metrics: slugs.map((slug) => ({ slug, values: [100, 120, 140, 130] })) },
      fetchedAt: NOW,
    });
  const sections = (db: Database, connected: SourceId[], id: string) => workoutDetail(db, connected, id)?.sections;

  test('with Peloton alone each ride has one metric per metric its graph reports, or none when no graph was stored', () => {
    const db = tempDb();
    for (const n of [1, 2, 3]) workout(db, 'peloton', n);
    storeGraph(db, 'peloton-1', ['output', 'cadence', 'resistance', 'heart_rate']);
    storeGraph(db, 'peloton-2', ['heart_rate']);
    const slugs = (id: string) => sections(db, ['peloton'], id)?.map((x) => (x.kind === 'peloton' ? x.metrics.map((m) => m.slug) : x.kind));
    expect(slugs('peloton:peloton-1')).toEqual([['output', 'cadence', 'resistance', 'heart_rate']]);
    expect(slugs('peloton:peloton-2')).toEqual([['heart_rate']]);
    expect(sections(db, ['peloton'], 'peloton:peloton-3')).toEqual([{ kind: 'peloton', metrics: [] }]);
    expect(workoutDetail(db, ['peloton'], 'peloton:peloton-3')?.merge).toBeNull();
  });

  test('a merged Oura and Peloton workout has both the merge details and the Peloton part', () => {
    const db = tempDb();
    seedMergeSessions(db);
    storeGraph(db, 's1', ['output', 'heart_rate']);
    const detail = workoutDetail(db, SOURCES.map((s) => s.id), 'oura:s1');
    expect(detail?.merge?.canSplit).toBe(true);
    expect(detail?.sections).toEqual([
      { kind: 'peloton', metrics: [expect.objectContaining({ slug: 'output' }), expect.objectContaining({ slug: 'heart_rate' })] },
    ]);
  });
});

describe('parseHistoryQuery', () => {
  test('a type is one of the workout types; absent or empty is all', () => {
    expect(parseHistoryQuery({})).toEqual({ ok: true, type: null, source: null, range: DEFAULT_RANGE, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: '' })).toEqual({ ok: true, type: null, source: null, range: DEFAULT_RANGE, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'cardio' })).toEqual({ ok: true, type: 'cardio', source: null, range: DEFAULT_RANGE, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'yoga' }).ok).toBe(false);
  });

  test('a source is one of the sources; absent or empty is all', () => {
    expect(parseHistoryQuery({ source: 'peloton' })).toMatchObject({ ok: true, source: 'peloton' });
    expect(parseHistoryQuery({ source: '' })).toMatchObject({ ok: true, source: null });
    expect(parseHistoryQuery({ source: 'strava' })).toEqual({ ok: false, error: 'Unknown source: strava' });
  });

  test('pages is a positive whole number of pages, at most HISTORY_MAX_PAGES', () => {
    expect(parseHistoryQuery({ pages: '2' })).toMatchObject({ ok: true, limit: 2 * HISTORY_PAGE });
    expect(parseHistoryQuery({ pages: '999999' })).toMatchObject({ ok: true, limit: HISTORY_MAX_PAGES * HISTORY_PAGE });
    for (const pages of ['0', '-5', '2.5', 'ten']) expect(parseHistoryQuery({ pages }).ok).toBe(false);
  });
});
