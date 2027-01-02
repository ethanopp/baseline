import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { activity } from './activity';
import { cardioEffort } from './cardio';
import {
  type ExpectedSession,
  type HandChoices,
  NOW,
  SESSION_DAY,
  SESSION_WEEK,
  applyHandChoices,
  expectedSessions,
  seedMergeSessions,
} from './merge.fixture';
import { muscleMap } from './muscles';
import { type KpiSection, kpiTiles } from './overview';
import { strengthPage } from './strength';
import { weekly } from './weekly';
import { connectedWorkouts, mergedWorkoutList } from './workout-records';
import { mergeWorkoutsByHand, splitWorkout, workoutDetail, workoutHistory } from './workouts';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-merged-totals-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const IDS: SourceId[] = SOURCES.map((s) => s.id);
/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

const tile = (sections: KpiSection[], id: string) => sections.flatMap((s) => s.tiles).find((t) => t.id === id)?.value ?? null;
const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);

/** Every total that counts workouts, as the app computes it. */
function totals(db: Database, connected: SourceId[]) {
  const kpis = kpiTiles(db, connected, NOW).sections['30d'];
  const year = activity(db, connected, NOW);
  const effort = cardioEffort(db, connected, NOW);
  const map = muscleMap(db, connected, NOW);
  const week = weekly(db, connected, NOW)?.weeks.find((w) => w.start === SESSION_WEEK)?.values;
  return {
    // KPI bar: workouts and training time over the last 30 days.
    kpiWorkouts: tile(kpis, 'workouts'),
    kpiTrainingTime: tile(kpis, 'trainingTime'),
    // Heatmap: the workouts its days list, and the day's minutes.
    heatmapWorkouts: year ? sum(year.days.map((d) => d.workouts.length)) || null : null,
    heatmapMinutes: year?.days.find((d) => d.day === SESSION_DAY)?.minutes ?? null,
    // Cardio effort: the sessions' week's cardio and strength workouts, charted once a workout is scored.
    cardioWeek: effort ? (effort.weeks.find((w) => w.start === SESSION_WEEK)?.workouts.length ?? 0) : null,
    // Muscle map: the workouts that loaded any muscle.
    muscleWorkouts: new Set(map?.muscles.flatMap((m) => m.workouts.map((w) => w.id))).size,
    history: workoutHistory(db, connected, NOW, { type: null, source: null, range: 'all', limit: 100 }).workouts.length,
    weeklyWorkouts: week?.workouts ?? null,
    weeklyS: week?.trainingS ?? null,
    strengthSessions: strengthPage(db, connected, NOW).training?.all.find((t) => t.id === 'sessions')?.value ?? 0,
  };
}

/** What `totals` should be for the expected sessions. */
function expectedTotals(sessions: ExpectedSession[], connected: SourceId[]): ReturnType<typeof totals> {
  const count = sessions.length || null;
  const minutes = sum(sessions.map((s) => s.durationS)) || null;
  const ofType = (type: string) => sessions.filter((s) => s.workoutType === type).length;
  // No record has heart-rate samples, so every cardio and strength workout with a length is estimated.
  const charted = sessions.some((s) => (s.workoutType === 'cardio' || s.workoutType === 'strength') && s.durationS);
  return {
    kpiWorkouts: count,
    kpiTrainingTime: minutes,
    heatmapWorkouts: count,
    heatmapMinutes: minutes === null ? null : Math.round(minutes / 60),
    cardioWeek: charted ? ofType('cardio') + ofType('strength') : null,
    muscleWorkouts: sessions.filter((s) => s.loadsMuscles).length,
    history: sessions.length,
    weeklyWorkouts: count,
    weeklyS: minutes,
    strengthSessions: ofType('strength'),
  };
}

/** The counts among the totals, each one per workout. */
const COUNTS = ['kpiWorkouts', 'heatmapWorkouts', 'cardioWeek', 'muscleWorkouts', 'history', 'weeklyWorkouts'] as const;
const BOTH: HandChoices = { split: true, merge: true };
/** Which records form each workout. */
const groupings = (db: Database) => mergedWorkoutList(db, IDS).map((w) => w.members.map((m) => `${m.source}:${m.vendorId}`));

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  const workoutSourceCount = connected.filter((s) => s !== 'withings').length;

  test('every total counts a session several sources recorded once, and each record as it is with one source', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const sessions = expectedSessions(connected);
    // With fewer than two workout-recording sources, every stored record is a workout, as before merging.
    if (workoutSourceCount < 2) {
      const records = connectedWorkouts(db, connected);
      const stored = db.query<{ n: number }, string[]>(`SELECT count(*) AS n FROM ${records.sql} w`).get(...records.params);
      expect(sessions.length).toBe(stored?.n ?? 0);
    }
    expect(totals(db, connected)).toEqual(expectedTotals(sessions, connected));
  });

  test("the person's split and merge reach every total; with fewer than two workout sources nothing changes and nothing is offered", () => {
    const db = tempDb();
    seedMergeSessions(db);
    const before = totals(db, connected);
    applyHandChoices(db, BOTH);
    expect(totals(db, connected)).toEqual(expectedTotals(expectedSessions(connected, BOTH), connected));
    if (workoutSourceCount < 2) {
      expect(totals(db, connected)).toEqual(before);
      for (const w of workoutHistory(db, connected, NOW, { type: null, source: null, range: 'all', limit: 100 }).workouts) {
        expect(workoutDetail(db, connected, w.id)?.merge ?? null).toBeNull();
        expect(splitWorkout(db, connected, w.id).ok).toBe(false);
        expect(mergeWorkoutsByHand(db, connected, w.id, 'peloton:s5').ok).toBe(false);
      }
      expect(totals(db, connected)).toEqual(before);
    }
  });
});

describe("the person's split and merge, every source connected", () => {
  test('a split workout counts as separate workouts in every total, and a hand-merged pair once', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const before = totals(db, IDS);
    expect(splitWorkout(db, IDS, 'oura:s1')).toEqual({ ok: true });
    const split = totals(db, IDS);
    expect(split).toEqual(expectedTotals(expectedSessions(IDS, { split: true }), IDS));
    for (const c of COUNTS) expect(split[c]).toBe((before[c] as number) + 1);
    expect(mergeWorkoutsByHand(db, IDS, 'oura:s4', 'peloton:s5')).toEqual({ ok: true });
    const merged = totals(db, IDS);
    expect(merged).toEqual(expectedTotals(expectedSessions(IDS, BOTH), IDS));
    for (const c of COUNTS) expect(merged[c]).toBe((split[c] as number) - 1);
  });

  test('both choices survive a re-sync of the same records and a change of ranks', () => {
    const db = tempDb();
    seedMergeSessions(db);
    splitWorkout(db, IDS, 'oura:s1');
    mergeWorkoutsByHand(db, IDS, 'oura:s4', 'peloton:s5');
    const chosen = groupings(db);
    const after = totals(db, IDS);
    seedMergeSessions(db);
    expect(groupings(db)).toEqual(chosen);
    expect(totals(db, IDS)).toEqual(after);
    writeSettings(db, { measureSources: { heartRate: ['peloton'], workoutName: ['oura'] } });
    expect(groupings(db)).toEqual(chosen);
    const reranked = totals(db, IDS);
    for (const c of COUNTS) expect(reranked[c]).toBe(after[c]);
    // Only the values and the lead follow the ranks: Oura now names the hand-merged walk.
    expect(mergedWorkoutList(db, IDS).find((w) => w.id === 'oura:s4')?.source).toBe('oura');
  });

  test('splitting a workout three sources recorded makes three workouts', () => {
    const db = tempDb();
    seedMergeSessions(db);
    // Tonal also recorded the first session's run.
    const run = mergedWorkoutList(db, IDS).find((w) => w.id === 'oura:s1');
    upsertWorkoutSummary(db, {
      source: 'tonal',
      vendorId: 's1',
      startedAt: run?.started_at as string,
      endedAt: run?.ended_at as string,
      kind: 'running',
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
      imported: null,
    });
    const history = () => workoutHistory(db, IDS, NOW, { type: null, source: null, range: 'all', limit: 100 }).workouts.length;
    const before = history();
    expect(groupings(db)[0]).toHaveLength(3);
    expect(splitWorkout(db, IDS, 'oura:s1')).toEqual({ ok: true });
    expect(history()).toBe(before + 2);
    expect(groupings(db).slice(0, 3)).toEqual([['oura:s1'], ['tonal:s1'], ['peloton:s1']]);
  });
});

test('Workout History filtered by a source lists every workout it recorded, whichever record leads', () => {
  const db = tempDb();
  seedMergeSessions(db);
  const history = (source: SourceId) =>
    workoutHistory(db, IDS, NOW, { type: null, source, range: 'all', limit: 100 }).workouts.map((w) => w.source);
  // Oura recorded four sessions; Peloton leads one and Tonal another of them.
  expect(history('oura').sort()).toEqual(['oura', 'oura', 'peloton', 'tonal']);
  // Peloton recorded three, its imported copy of Oura's yardwork led by Oura.
  expect(history('peloton').sort()).toEqual(['oura', 'peloton', 'peloton']);
  expect(history('withings')).toEqual([]);
});

test('a record shorter than the minimum length is in no total, list or chart, and back in all of them at 0', () => {
  const db = tempDb();
  seedMergeSessions(db);
  const before = totals(db, IDS);
  // A Peloton start backed out of after 50 s, late on the session day, on its own.
  const start = new Date(`${SESSION_DAY}T21:00:00`).getTime();
  upsertWorkoutSummary(db, {
    source: 'peloton',
    vendorId: 'backed-out',
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + 50_000).toISOString(),
    kind: 'running',
    workoutType: 'cardio',
    name: '30 min Intervals Run',
    durationS: 50,
    calories: null,
    distanceM: null,
    avgHr: null,
    maxHr: null,
    output: null,
    effort: 1,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg: null,
    hrSeries: null,
    intensity: null,
    imported: false,
    plannedS: 1800,
  });
  expect(totals(db, IDS)).toEqual(before);
  writeSettings(db, { minWorkoutMinutes: 0 });
  const shown = totals(db, IDS);
  for (const count of ['history', 'weeklyWorkouts', 'heatmapWorkouts', 'kpiWorkouts'] as const) {
    expect(shown[count]).toBe((before[count] ?? 0) + 1);
  }
});
