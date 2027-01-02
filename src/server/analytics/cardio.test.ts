import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, type Intensity, openDb, upsertDailyScores, upsertRaw, upsertWorkoutSummary } from '../db';
import { type MaxHeartRate, writeSettings } from '../settings';
import { EFFORT } from './cardio-effort';
import { HR_SAMPLE_MAX_S } from './hr-samples';
import { cardRanges, RANGES, type RangeId } from './ranges';
import type { SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import {
  type FitnessTrend,
  type CardioRow,
  type EffortWeek,
  type ScoredRow,
  FITNESS_MIN_WORKOUTS,
  type FitnessMetricId,
  PLAUSIBLE,
  SIGNAL_SMOOTHING_DAYS,
  type SignalSeries,
  cardioEffort,
  cardioFigures,
  cardioPage,
  heartRateZones,
  metricValue,
  cardioSignalFigures,
  cardioSignals,
  cardioWorkoutTiles,
  distanceByYear,
  rollingMean,
  statusOf,
  USUAL_RANGE,
  usualDailyRanges,
  usualRange,
  weeklyEffort,
} from './cardio';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-cardio-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A Sunday, server-local noon. */
const NOW = new Date(2026, 5, 14, 12);
const TODAY = '2026-06-14';
/** Server-local noon on a day, as stored. */
const noonOf = (day: string) => new Date(`${day}T12:00:00`).toISOString();
/** The Sunday n weeks before this one. */
const weeksAgo = (n: number) => addDays(TODAY, -7 * n);

let seq = 0;
/** A counted cardio workout of one record. */
const row = (source: SourceId, day: string, extra: Partial<CardioRow> = {}): CardioRow => ({
  id: `${source}:${source}-${++seq}`,
  source,
  startedAt: noonOf(day),
  endedAt: new Date(Date.parse(noonOf(day)) + 2_700_000).toISOString(),
  workoutType: 'cardio',
  name: null,
  kind: 'cycling',
  intensity: null,
  durationS: 2700,
  distanceM: null,
  avgHr: 132,
  output: null,
  hrSeries: null,
  ...extra,
});
/** A workout with its score, as `weeklyEffort` reads it; a strength one is estimated. */
const scored = (source: SourceId, day: string, effort: number | null, extra: Partial<CardioRow> = {}): ScoredRow => {
  const r = row(source, day, extra);
  return { row: r, effort: effort === null ? null : { value: effort, estimated: r.workoutType === 'strength' } };
};

/** A sample every 5 s over `minutes`, all at `bpm`: dense, as Peloton's graph. Made up. */
const steady = (minutes: number, bpm: number): [number, number][] =>
  Array.from({ length: (minutes * 60) / 5 }, (_, i) => [i * 5, bpm]);
const MAX_200: MaxHeartRate = { kind: 'max', bpm: 200 };
/** `minutes` at one heart rate reserve, by the formula, with no resting value stored (EFFORT.restingFallback). */
const atHrr = (minutes: number, hrr: number) =>
  EFFORT.scale * (minutes * Math.max(hrr - EFFORT.floor, 0) * Math.exp(EFFORT.growth * hrr)) ** EFFORT.power;
/** The bpm at a heart rate reserve, resting 60 and max 200. */
const bpmAt = (hrr: number) => 60 + hrr * 140;
/** A strength workout's estimate from its minutes. */
const estimate = (minutes: number) => EFFORT.strengthEstimate.perMinute * minutes + EFFORT.strengthEstimate.plus;
/** A score to 6 places, so sums compare without float noise; null stays null. */
function r6(n: number): number;
function r6(n: number | null): number | null;
function r6(n: number | null): number | null {
  return n === null ? null : Math.round(n * 1e6) / 1e6;
}

/** Every workout has a sheet. */
const ALL = () => true;

/** The charted week starting on `start`. */
const weekOf = (weeks: EffortWeek[] | undefined, start: string) => weeks?.find((w) => w.start === start);

describe('usualRange', () => {
  test('the middle half of 12 weeks, interpolated between neighbours', () => {
    expect(usualRange([120, 10, 50, 30, 110, 20, 90, 0, 60, 100, 40, 70])).toEqual({ low: 27.5, high: 92.5 });
  });

  test('no range without 12 weeks', () => {
    expect(usualRange([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110])).toBeNull();
  });
});

describe('statusOf', () => {
  const range = { low: 27.5, high: 92.5 };
  test('above, within, below; a boundary is within; no range, no word', () => {
    expect(statusOf(93, range)).toBe('above');
    expect(statusOf(50, range)).toBe('within');
    expect(statusOf(27, range)).toBe('below');
    expect(statusOf(27.5, range)).toBe('within');
    expect(statusOf(92.5, range)).toBe('within');
    expect(statusOf(50, null)).toBeNull();
  });
});

describe('weeklyEffort', () => {
  /** The last complete week, the one before today's. */
  const LAST = weeksAgo(1);
  // An early unscored workout, four weeks of 1000, then twelve weeks where week k has (k+1)·10
  // (week 5 as two rides of 30, week 7 with nothing), then the last complete week: a ride of 150, an
  // Oura walk with no score, an Oura ride of 25 and an estimated lift of 12. This week, still
  // in progress, has a ride of 400.
  function rows(): ScoredRow[] {
    const out: ScoredRow[] = [scored('oura', weeksAgo(20), null)];
    for (let n = 17; n >= 14; n--) out.push(scored('peloton', addDays(weeksAgo(n), 1), 1000));
    for (let k = 0; k < 12; k++) {
      const sunday = weeksAgo(13 - k);
      if (k === 7) continue;
      if (k === 5) out.push(scored('peloton', sunday, 30), scored('peloton', addDays(sunday, 6), 30));
      else out.push(scored('peloton', addDays(sunday, 2), (k + 1) * 10));
    }
    out.push(scored('oura', addDays(LAST, 1), null, { name: 'Evening walk', kind: 'walking', avgHr: null }));
    out.push(scored('oura', addDays(LAST, 2), 25, { name: 'Outdoor ride' }));
    out.push(scored('tonal', addDays(LAST, 3), 12, { name: 'Full body', kind: 'Strength', workoutType: 'strength', avgHr: null }));
    out.push(scored('peloton', LAST, 150, { name: '45 min Ride' }));
    out.push(scored('peloton', TODAY, 400, { name: 'Ride in progress' }));
    return out;
  }
  /** Seen on a Thursday, four days into the week in progress. */
  const weeks = () => weeklyEffort(rows(), addDays(TODAY, 4), ALL);

  test('weeks run from the first scored workout to the one in progress, Sunday to Saturday', () => {
    const w = weeks();
    expect(w.map((x) => x.start)).toEqual(Array.from({ length: 18 }, (_, i) => weeksAgo(17 - i)));
    expect(w.at(-1)).toMatchObject({ start: '2026-06-14', end: '2026-06-20', inProgress: true });
    expect(w.filter((x) => x.inProgress)).toHaveLength(1);
    expect(w.at(-1)?.workouts.map((x) => x.name)).toEqual(['Ride in progress']);
  });

  test('sums the scores, strength included; two rides add up; a week without a workout is 0', () => {
    expect(weeks().map((x) => x.effort)).toEqual([1000, 1000, 1000, 1000, 10, 20, 30, 40, 50, 60, 70, 0, 90, 100, 110, 120, 187, 400]);
    expect(weeks()[9]?.workouts).toHaveLength(2);
    expect(weeks()[11]?.workouts).toEqual([]);
  });

  test('every workout of the week is listed, newest first, a strength one marked estimated, one without a score unscored', () => {
    expect(weekOf(weeks(), LAST)?.workouts.map((w) => [w.source, w.workoutType, w.name, w.effort, w.estimated, w.avgHr])).toEqual([
      ['tonal', 'strength', 'Full body', 12, true, null],
      ['oura', 'cardio', 'Outdoor ride', 25, false, 132],
      ['oura', 'cardio', 'Evening walk', null, false, null],
      ['peloton', 'cardio', '45 min Ride', 150, false, 132],
    ]);
  });

  test("the last complete week's range is the middle half of only the 12 weeks just before it, and it is above", () => {
    const last = weekOf(weeks(), LAST);
    // The four weeks of 1000 are more than 12 back, so they are outside the window.
    expect(last?.range).toEqual({ low: 27.5, high: 92.5 });
    expect(last?.status).toBe('above');
    // Fewer than 12 weeks before: no range and no word.
    expect(weeks()[11]).toMatchObject({ range: null, status: null });
  });

  test('the week in progress has its range but no status until it ends', () => {
    // The middle half of 0, 20, 30, 40, 50, 60, 70, 90, 100, 110, 120 and 187.
    const range = { low: 37.5, high: 102.5 };
    expect(weeks().at(-1)).toMatchObject({ start: TODAY, effort: 400, range, status: null, inProgress: true });
    // The same week, seen a week later.
    const ended = weekOf(weeklyEffort(rows(), addDays(TODAY, 7), ALL), TODAY);
    expect(ended).toMatchObject({ effort: 400, range, status: 'above', inProgress: false });
  });

  test('on a Sunday the chart ends with the new week, at 0 until its first workout', () => {
    const before = rows().filter((r) => r.row.name !== 'Ride in progress');
    const latest = weeklyEffort(before, TODAY, ALL).at(-1);
    expect(latest).toMatchObject({ start: TODAY, effort: 0, workouts: [], status: null, inProgress: true });
    expect(latest?.range).not.toBeNull();
  });

  test('each workout opens as the function passed in says', () => {
    const last = weekOf(weeklyEffort(rows(), addDays(TODAY, 4), (id) => id.startsWith('tonal')), LAST);
    expect(last?.workouts.map((w) => [w.source, w.opens])).toEqual([
      ['tonal', true],
      ['oura', false],
      ['oura', false],
      ['peloton', false],
    ]);
  });

  test('nothing scored: no weeks', () => {
    expect(weeklyEffort([scored('oura', LAST, null)], TODAY, ALL)).toEqual([]);
    expect(weeklyEffort([], TODAY, ALL)).toEqual([]);
  });

  test('every week since the first scored one, however old, and an old week keeps its usual range', () => {
    // Two years of weeks of 100, but for one of 300, 60 weeks ago.
    const w = weeklyEffort(Array.from({ length: 105 }, (_, i) => scored('peloton', weeksAgo(104 - i), i === 44 ? 300 : 100)), TODAY, ALL);
    expect(w).toHaveLength(105);
    expect(w[0]).toMatchObject({ start: weeksAgo(104), effort: 100, range: null });
    expect(w[44]).toMatchObject({ start: weeksAgo(60), effort: 300, range: { low: 100, high: 100 }, status: 'above' });
  });
});

describe('cardioEffort', () => {
  function workout(
    db: Database,
    source: SourceId,
    day: string,
    {
      workoutType = 'cardio',
      kind = workoutType === 'cardio' ? 'cycling' : 'strength_training',
      effort = null,
      hrSeries = null,
      intensity = null,
      minutesLater = 0,
    }: {
      workoutType?: WorkoutType;
      kind?: string;
      effort?: number | null;
      hrSeries?: [number, number][] | null;
      intensity?: Intensity | null;
      minutesLater?: number;
    } = {},
  ) {
    const start = new Date(Date.parse(noonOf(day)) + minutesLater * 60_000).toISOString();
    upsertWorkoutSummary(db, {
      source,
      vendorId: `${source}-${++seq}`,
      startedAt: start,
      endedAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
      kind,
      workoutType,
      name: null,
      durationS: 1800,
      calories: null,
      distanceM: null,
      avgHr: hrSeries?.[0]?.[1] ?? null,
      maxHr: null,
      output: null,
      effort,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries,
      intensity,
    });
  }
  /** Oura's all-day samples for a UTC date, as its heartrate endpoint stores them: made up. */
  function ouraSamples(db: Database, samples: { at: Date; bpm: number }[]) {
    const byDate = new Map<string, { bpm: number; timestamp: string }[]>();
    for (const s of samples) {
      const date = s.at.toISOString().slice(0, 10);
      byDate.set(date, [...(byDate.get(date) ?? []), { bpm: s.bpm, timestamp: s.at.toISOString() }]);
    }
    for (const [date, payload] of byDate) upsertRaw(db, { source: 'oura', kind: 'heartrate_day', vendorId: date, payload, fetchedAt: NOW });
  }
  /** One Oura sample every `every` seconds from `start` over `minutes`, at `bpm`. */
  const ouraOver = (start: string, minutes: number, every: number, bpm: number) =>
    Array.from({ length: (minutes * 60) / every }, (_, i) => ({ at: new Date(Date.parse(start) + i * every * 1000), bpm }));

  /** A day in the last complete week. `NOW` is a Sunday, so the week in progress has only just begun. */
  const LAST = weeksAgo(1);
  const sums = (db: Database, connected: SourceId[]) => cardioEffort(db, connected, NOW)?.weeks.map((w) => [w.start, r6(w.effort)]);
  const listed = (db: Database, connected: SourceId[]) =>
    weekOf(cardioEffort(db, connected, NOW)?.weeks, LAST)?.workouts.map((w) => [w.source, w.workoutType, r6(w.effort), w.estimated]);

  test("absent when no workout is scored; a source's stored effort is not a score", () => {
    const db = tempDb();
    expect(cardioEffort(db, ['oura'], NOW)).toBeNull();
    // Peloton's Strive Score stored with a ride, with no heart rate: no longer scores it; the ride is estimated.
    workout(db, 'peloton', LAST, { effort: 300 });
    writeSettings(db, { maxHeartRate: MAX_200 });
    expect(listed(db, ['peloton'])).toEqual([['peloton', 'cardio', EFFORT.cardioEstimate.walking.moderate, true]]);
    expect(cardioEffort(db, [], NOW)).toBeNull();
  });

  test("cardio without heart rate is estimated from its kind and Oura's intensity, and counts in its week", () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'oura', LAST, { kind: 'walking', intensity: 'easy' });
    workout(db, 'oura', LAST, { kind: 'running', intensity: 'hard', minutesLater: 120 });
    workout(db, 'oura', LAST, { kind: 'running', minutesLater: 240 });
    const { running, walking } = EFFORT.cardioEstimate;
    expect(listed(db, ['oura'])).toEqual([
      ['oura', 'cardio', running.moderate, true],
      ['oura', 'cardio', running.hard, true],
      ['oura', 'cardio', walking.easy, true],
    ]);
    expect(sums(db, ['oura'])).toEqual([
      [LAST, r6(running.moderate + running.hard + walking.easy)],
      [TODAY, 0],
    ]);
  });

  test('charted from the first scored workout, though its week is still in progress', () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'oura', TODAY, { hrSeries: steady(30, bpmAt(0.7)) });
    workout(db, 'tonal', TODAY, { workoutType: 'strength', minutesLater: 120 });
    const weeks = cardioEffort(db, ['oura', 'tonal'], NOW)?.weeks;
    expect(weeks).toHaveLength(1);
    expect(weeks?.[0]).toMatchObject({ start: TODAY, range: null, status: null, inProgress: true });
    expect(weeks?.[0]?.workouts.map((w) => w.source)).toEqual(['tonal', 'oura']);
  });

  test("cardio from heart rate and strength by estimate share the chart; Peloton's Strive Score is replaced by heart rate", () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'peloton', weeksAgo(2), { effort: 412, hrSeries: steady(30, bpmAt(0.7)) });
    workout(db, 'peloton', LAST, { effort: 300, hrSeries: steady(30, bpmAt(0.5)) });
    workout(db, 'tonal', LAST, { workoutType: 'strength', minutesLater: 120 });
    workout(db, 'tonal', LAST, { workoutType: 'warmup', kind: 'Warm-up', minutesLater: 240 });
    const chart = cardioEffort(db, ['peloton', 'tonal'], NOW);
    expect(chart?.needsMaxHeartRate).toBe(false);
    expect(chart?.weeks.map((w) => [w.start, r6(w.effort)])).toEqual([
      [weeksAgo(2), r6(atHrr(30, 0.7))],
      [LAST, r6(atHrr(30, 0.5) + estimate(30))],
      [TODAY, 0],
    ]);
    expect(listed(db, ['peloton', 'tonal'])).toEqual([
      ['tonal', 'strength', r6(estimate(30)), true],
      ['peloton', 'cardio', r6(atHrr(30, 0.5)), false],
    ]);
  });

  test("a workout without heart rate takes Oura's all-day samples over its time, for its score and its heart rate", () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    const lift = noonOf(LAST);
    workout(db, 'tonal', LAST, { workoutType: 'strength' });
    // A sample a minute over the whole 30 minutes, and some outside it that are not taken.
    ouraSamples(db, [
      ...ouraOver(new Date(Date.parse(lift) - 600_000).toISOString(), 10, 60, 190),
      ...ouraOver(lift, 30, 60, bpmAt(0.7)),
      ...ouraOver(new Date(Date.parse(lift) + 1_860_000).toISOString(), 10, 60, 190),
    ]);
    const lifted = () => weekOf(cardioEffort(db, ['oura', 'tonal'], NOW)?.weeks, LAST)?.workouts[0];
    expect(lifted()).toMatchObject({ workoutType: 'strength', estimated: false, avgHr: bpmAt(0.7) });
    expect(r6(lifted()?.effort ?? null)).toBe(r6(atHrr(30, 0.7)));
    // Oura not connected: nothing to take, so the lift is estimated from its length.
    expect(listed(db, ['tonal'])).toEqual([['tonal', 'strength', r6(estimate(30)), true]]);
  });

  test('samples covering under half of a strength workout leave it estimated; a workout with its own samples keeps them', () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    const lift = noonOf(LAST);
    workout(db, 'tonal', LAST, { workoutType: 'strength' });
    // Every 5 minutes, as Oura's ordinary samples: 6 × 60 s of 30 minutes.
    ouraSamples(db, ouraOver(lift, 30, 300, bpmAt(0.7)));
    expect(listed(db, ['oura', 'tonal'])).toEqual([['tonal', 'strength', r6(estimate(30)), true]]);
    const ride = new Date(Date.parse(lift) + 7_200_000).toISOString();
    workout(db, 'peloton', LAST, { hrSeries: steady(30, bpmAt(0.5)), minutesLater: 120 });
    ouraSamples(db, [...ouraOver(lift, 30, 300, bpmAt(0.7)), ...ouraOver(ride, 30, 5, 190)]);
    expect(listed(db, ['oura', 'peloton', 'tonal'])?.[0]).toEqual(['peloton', 'cardio', r6(atHrr(30, 0.5)), false]);
  });

  test("one session recorded by Peloton and Oura counts once, with the heart-rate measure's samples", () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'peloton', LAST, { effort: 300, hrSeries: steady(30, bpmAt(0.7)) });
    workout(db, 'oura', LAST, { hrSeries: steady(30, bpmAt(0.7)) });
    const week = weekOf(cardioEffort(db, ['oura', 'peloton'], NOW)?.weeks, LAST);
    expect(r6(week?.effort ?? null)).toBe(r6(atHrr(30, 0.7)));
    expect(week?.workouts).toHaveLength(1);
  });

  test('without a max heart rate a cardio workout with heart rate makes the card ask for one; strength is still estimated', () => {
    const db = tempDb();
    workout(db, 'oura', LAST, { hrSeries: steady(30, 160) });
    expect(cardioEffort(db, ['oura'], NOW)).toMatchObject({ needsMaxHeartRate: true });
    workout(db, 'tonal', weeksAgo(2), { workoutType: 'strength' });
    const chart = cardioEffort(db, ['oura', 'tonal'], NOW);
    expect(chart?.needsMaxHeartRate).toBe(true);
    // The ride heart rate cannot score is estimated from its kind: a 30-minute moderate ride.
    expect(chart?.weeks.map((w) => r6(w.effort))).toEqual([r6(estimate(30)), EFFORT.cardioEstimate.walking.moderate, 0]);
    expect(weekOf(chart?.weeks, LAST)?.workouts.map((w) => [w.effort, w.estimated])).toEqual([[EFFORT.cardioEstimate.walking.moderate, true]]);
  });

  test('an unticked kind leaves the weekly effort and the list, strength too, and comes back when ticked again', () => {
    const db = tempDb();
    workout(db, 'tonal', weeksAgo(2), { workoutType: 'strength' });
    workout(db, 'tonal', LAST, { workoutType: 'strength' });
    workout(db, 'tonal', LAST, { workoutType: 'strength', kind: 'Yoga flow', minutesLater: 120 });
    const last = () => {
      const week = weekOf(cardioEffort(db, ['tonal'], NOW)?.weeks, LAST);
      return [r6(week?.effort ?? null), week?.workouts.map((w) => w.kind)];
    };
    expect(last()).toEqual([r6(2 * estimate(30)), ['Yoga flow', 'strength_training']]);
    writeSettings(db, { excludedKinds: ['yogaflow'] });
    expect(last()).toEqual([r6(estimate(30)), ['strength_training']]);
    writeSettings(db, { excludedKinds: [] });
    expect(last()).toEqual([r6(2 * estimate(30)), ['Yoga flow', 'strength_training']]);
  });

  test('scored on read: history, the max heart rate and resting heart rate need no sync', () => {
    const db = tempDb();
    workout(db, 'peloton', weeksAgo(2), { hrSeries: steady(30, bpmAt(0.7)) });
    workout(db, 'tonal', LAST, { workoutType: 'strength' });
    // Without a max heart rate the ride is estimated (a 30-minute moderate ride); with one, scored from heart rate.
    expect(sums(db, ['oura', 'peloton', 'tonal'])).toEqual([
      [weeksAgo(2), EFFORT.cardioEstimate.walking.moderate],
      [LAST, r6(estimate(30))],
      [TODAY, 0],
    ]);
    writeSettings(db, { maxHeartRate: MAX_200 });
    expect(sums(db, ['oura', 'peloton', 'tonal'])).toEqual([
      [weeksAgo(2), r6(atHrr(30, 0.7))],
      [LAST, r6(estimate(30))],
      [TODAY, 0],
    ]);
    // Oura's resting heart rate of 88 the day before: (158 − 88) / 112 is HRR 0.625.
    upsertDailyScores(db, { source: 'oura', day: addDays(weeksAgo(2), -1), restingHr: 88 });
    expect(sums(db, ['oura', 'peloton', 'tonal'])?.[0]).toEqual([weeksAgo(2), r6(atHrr(30, 0.625))]);
    // Oura not connected: its resting heart rate is not read.
    expect(sums(db, ['peloton', 'tonal'])?.[0]).toEqual([weeksAgo(2), r6(atHrr(30, 0.7))]);
  });
});

describe('cardioFigures', () => {
  const LABELS = new Map([
    ['cycling', 'Cycling'],
    ['running', 'Running'],
    ['rowing', 'Rowing'],
  ]);
  /** A day `n` days before today. 30 days runs from ago(29), so its 7-day steps start at ago(29), ago(22), ago(15), ago(8), ago(1). */
  const ago = (n: number) => addDays(TODAY, -n);
  const w = (kind: string, daysAgo: number, output: number | null, avgHr: number | null, extra: Partial<CardioRow> = {}) =>
    row('peloton', ago(daysAgo), { kind, output, avgHr, ...extra });
  const page = (rows: CardioRow[]) => cardioFigures(rows, LABELS, TODAY);
  const points = (p: FitnessTrend, range: RangeId, metric: FitnessMetricId) =>
    Object.fromEntries(p.lines[range][metric].map((l) => [l.key, l.points.map((pt) => [pt.day, pt.value])]));

  test('output per heartbeat, a line per type, as whole percent change from the first step', () => {
    const p = page([
      w('cycling', 29, 200, 100),
      w('cycling', 22, 220, 100),
      w('cycling', 15, 210, 100),
      w('Running', 29, 100, 125),
      w('running', 22, 110, 125),
      w('running', 8, 90, 125),
    ]);
    expect(points(p, '30d', 'perBeat')).toEqual({
      cycling: [
        [ago(29), 0],
        [ago(22), 10],
        [ago(15), 5],
      ],
      running: [
        [ago(29), 0],
        [ago(22), 10],
        [ago(8), -10],
      ],
    });
    expect(p.lines['30d'].perBeat.map((l) => l.workouts)).toEqual([3, 3]);
  });

  test("a step's workouts average into one point on its first day; a step without any has none", () => {
    const p = page([w('cycling', 29, 200, 100), w('cycling', 27, 240, 100), w('cycling', 8, 264, 100)]);
    expect(points(p, '30d', 'perBeat')).toEqual({
      cycling: [
        [ago(29), 0],
        [ago(8), 20],
      ],
    });
  });

  test('a workout without output or heart rate (or with 0) is left out of per heartbeat; with output it still counts for output', () => {
    const p = page([
      w('cycling', 29, 200, 100),
      w('cycling', 22, 220, 100),
      w('cycling', 15, 400, null),
      w('cycling', 8, 400, 0),
      w('cycling', 1, null, 150),
      w('cycling', 0, 0, 150),
    ]);
    expect(p.lines['30d'].perBeat).toEqual([]);
    expect(p.lines['30d'].output.map((l) => [l.key, l.workouts])).toEqual([['cycling', 4]]);
    expect(points(p, '30d', 'output').cycling).toEqual([
      [ago(29), 0],
      [ago(22), 10],
      [ago(15), 100],
      [ago(8), 100],
    ]);
  });

  test(`a type needs ${FITNESS_MIN_WORKOUTS} qualifying workouts in a range; one 40 days ago is in 90 days and 1 year, not 30`, () => {
    const rows = [
      ...Array.from({ length: FITNESS_MIN_WORKOUTS - 1 }, (_, i) => w('cycling', i, 200, 100)),
      w('cycling', 40, 200, 100),
    ];
    const p = page(rows);
    expect(p.lines['30d'].perBeat).toEqual([]);
    expect(p.lines['90d'].perBeat.map((l) => l.workouts)).toEqual([FITNESS_MIN_WORKOUTS]);
    expect(p.lines['1y'].perBeat.map((l) => l.workouts)).toEqual([FITNESS_MIN_WORKOUTS]);
    expect(p.ranges.map((r) => [r.id, r.since])).toEqual([
      ['30d', ago(29)],
      ['90d', ago(89)],
      ['1y', ago(364)],
      ['all', null],
    ]);
  });

  test('all time holds every workout; its 7-day steps count from the first workout of any type, so lines share days', () => {
    const p = page([
      w('cycling', 700, 200, 100),
      w('cycling', 690, 300, 100),
      w('cycling', 1, 400, 100),
      w('running', 699, 100, 100),
      w('running', 680, 110, 100),
      w('running', 0, 120, 100),
    ]);
    expect(points(p, 'all', 'output')).toEqual({
      cycling: [
        [ago(700), 0],
        [ago(693), 50],
        [ago(7), 100],
      ],
      running: [
        [ago(700), 0],
        [ago(686), 10],
        [ago(0), 20],
      ],
    });
    expect(p.lines['1y'].output).toEqual([]);
  });

  test('the switch: output and pace lines differ from per heartbeat; pace lists only types with distance, lower is faster', () => {
    const run = (daysAgo: number, output: number, durationS: number) =>
      w('running', daysAgo, output, 125, { distanceM: 5000, durationS });
    const p = page([
      run(29, 100, 1500),
      run(22, 120, 1350),
      run(15, 100, 1500),
      w('rowing', 29, 200, 100),
      w('rowing', 22, 200, 100),
      w('rowing', 15, 200, 100),
    ]);
    expect(points(p, '30d', 'perBeat').running).toEqual([
      [ago(29), 0],
      [ago(22), 20],
      [ago(15), 0],
    ]);
    expect(points(p, '30d', 'output')).toEqual(points(p, '30d', 'perBeat'));
    expect(points(p, '30d', 'pace')).toEqual({
      running: [
        [ago(29), 0],
        [ago(22), -10],
        [ago(15), 0],
      ],
    });
    const pelotonOnly = page([w('cycling', 29, 200, 100), w('cycling', 22, 300, 100), w('cycling', 15, 200, 200)]);
    expect(points(pelotonOnly, '30d', 'output').cycling?.map(([, v]) => v)).toEqual([0, 50, 0]);
    expect(points(pelotonOnly, '30d', 'perBeat').cycling?.map(([, v]) => v)).toEqual([0, 50, -50]);
  });

  test('types: every type with a line, most qualifying workouts first, then by label; lines follow that order', () => {
    const many = (kind: string, n: number, extra: Partial<CardioRow> = {}) =>
      Array.from({ length: n }, (_, i) => w(kind, 300 - i, 200, 100, extra));
    const p = page([
      ...many('rowing', 3),
      ...many('running', 4),
      ...many('cycling', 3),
      ...many('stairClimbing', 5, { output: null, avgHr: null, distanceM: 100 }),
      ...many('walking', FITNESS_MIN_WORKOUTS - 1),
    ]);
    expect(p.types).toEqual([
      { key: 'stairclimbing', label: 'Stair Climbing' },
      { key: 'running', label: 'Running' },
      { key: 'cycling', label: 'Cycling' },
      { key: 'rowing', label: 'Rowing' },
    ]);
    expect(p.lines['1y'].perBeat.map((l) => l.key)).toEqual(['running', 'cycling', 'rowing']);
    expect(p.lines['1y'].pace.map((l) => l.key)).toEqual(['stairclimbing']);
    expect(page([]).types).toEqual([]);
  });
});

describe('metricValue', () => {
  const thirty = (extra: Partial<CardioRow>) => row('peloton', TODAY, { durationS: 1800, ...extra });

  test(`an average power above ${PLAUSIBLE.maxWatts} W has no output and no output per heartbeat`, () => {
    // 1080 kJ in 30 min is 600 W: the limit itself is kept.
    expect(metricValue(thirty({ output: 1080 }), 'output')).toBe(1080);
    expect(metricValue(thirty({ output: 1081 }), 'output')).toBeNull();
    expect(metricValue(thirty({ output: 2000, avgHr: 150 }), 'perBeat')).toBeNull();
    // Without a duration output cannot be judged, so it is kept.
    expect(metricValue(thirty({ output: 2000, durationS: null }), 'output')).toBe(2000);
  });

  test(`a speed above ${PLAUSIBLE.maxSpeedMps} m/s has no pace`, () => {
    expect(metricValue(thirty({ distanceM: 36_000 }), 'pace')).toBe(0.05);
    expect(metricValue(thirty({ distanceM: 36_001 }), 'pace')).toBeNull();
  });

  test(`output per heartbeat needs an average heart rate of ${PLAUSIBLE.heartRate.min} to ${PLAUSIBLE.heartRate.max} bpm`, () => {
    expect(metricValue(thirty({ output: 300, avgHr: 30 }), 'perBeat')).toBe(10);
    expect(metricValue(thirty({ output: 300, avgHr: 230 }), 'perBeat')).toBeCloseTo(300 / 230);
    expect(metricValue(thirty({ output: 300, avgHr: 29 }), 'perBeat')).toBeNull();
    expect(metricValue(thirty({ output: 300, avgHr: 231 }), 'perBeat')).toBeNull();
    // Heart rate alone never removes the output.
    expect(metricValue(thirty({ output: 300, avgHr: 231 }), 'output')).toBe(300);
  });
});

describe('distanceByYear', () => {
  const ran = (day: string, distanceM: number | null) => row('peloton', day, { distanceM });
  /** Each year with its total on each of `days`. */
  const totals = (rows: CardioRow[], today: string, days: string[]) =>
    distanceByYear(rows, today).map((y) => [y.year, days.map((d) => y.points.find((p) => p.day === d)?.value)]);

  test("running totals from January 1 to today, both years on this year's dates", () => {
    const rows = [
      ran('2026-01-03', 1000),
      ran('2026-01-03', 500),
      ran('2026-06-14', 2000),
      ran('2025-01-01', 300),
      ran('2025-06-14', 400),
      // Out: the day after today last year, two years back, no distance, the last day of last year.
      ran('2025-06-15', 9000),
      ran('2024-02-01', 9000),
      ran('2026-02-01', null),
      ran('2026-02-01', 0),
      ran('2025-12-31', 9000),
    ];
    expect(totals(rows, TODAY, ['2026-01-01', '2026-01-02', '2026-01-03', '2026-06-13', TODAY])).toEqual([
      [2026, [0, 0, 1500, 1500, 3500]],
      [2025, [300, 300, 300, 300, 700]],
    ]);
    // January 1 to June 14, every day once.
    for (const y of distanceByYear(rows, TODAY)) {
      expect(y.points).toHaveLength(165);
      expect([y.points[0]?.day, y.points.at(-1)?.day]).toEqual(['2026-01-01', TODAY]);
    }
  });

  test('a workout counts in its server-local year', () => {
    const at = (when: Date) => row('peloton', TODAY, { startedAt: when.toISOString(), distanceM: 100 });
    const rows = [at(new Date(2025, 11, 31, 23, 59)), at(new Date(2026, 0, 1, 0, 1))];
    expect(totals(rows, '2026-12-31', ['2026-01-01', '2026-12-30', '2026-12-31'])).toEqual([
      [2026, [100, 100, 100]],
      [2025, [0, 0, 100]],
    ]);
  });

  test('a February 29 last year first counts on March 1', () => {
    const rows = [ran('2024-02-28', 100), ran('2024-02-29', 10), ran('2024-03-01', 1), ran('2025-01-01', 5)];
    expect(totals(rows, '2025-03-02', ['2025-02-28', '2025-03-01'])).toEqual([
      [2025, [5, 5]],
      [2024, [100, 111]],
    ]);
  });

  test("on a February 29 this year, last year's total is the one through February 28", () => {
    const rows = [ran('2028-02-29', 10), ran('2027-02-28', 100), ran('2027-03-01', 1)];
    expect(totals(rows, '2028-02-29', ['2028-02-28', '2028-02-29'])).toEqual([
      [2028, [0, 10]],
      [2027, [100, 100]],
    ]);
  });

  test('last year only with distance by this day; this year at 0 beside it; neither, no years', () => {
    const years = (rows: CardioRow[]) => distanceByYear(rows, TODAY).map((y) => [y.year, y.points.at(-1)?.value]);
    expect(years([ran(TODAY, 10), ran('2025-06-15', 99)])).toEqual([[2026, 10]]);
    expect(years([ran('2025-06-14', 99)])).toEqual([[2026, 0], [2025, 99]]);
    expect(years([ran('2025-06-15', 99), ran(TODAY, null)])).toEqual([]);
    expect(distanceByYear([ran('2026-01-01', 10)], '2026-01-01')).toEqual([{ year: 2026, points: [{ day: '2026-01-01', value: 10 }] }]);
  });
});

describe('heartRateZones', () => {
  const zonesOver = (rows: CardioRow[], max: MaxHeartRate | null, range: RangeId = '30d') =>
    heartRateZones(rows, max, cardRanges(TODAY), TODAY)[range];
  const seconds = (z: ReturnType<typeof zonesOver>) => z.zones?.map((x) => x.seconds);

  test('time split across the six zones, each with its lower bound in bpm; a bound is inclusive', () => {
    const hrSeries: [number, number][] = [
      [0, 99],
      [60, 100],
      [120, 120],
      [180, 140],
      [240, 160],
      [300, 180],
    ];
    const z = zonesOver([row('oura', TODAY, { durationS: 360, hrSeries })], MAX_200);
    expect(z.zones).toEqual([0, 100, 120, 140, 160, 180].map((from) => ({ from, seconds: 60 })));
    expect(z).toMatchObject({ noHeartRateS: 0, totalS: 360 });
  });

  test("each workout's time is placed by the zones of its own day; the bounds shown are today's", () => {
    // Born 1991-06-05: 34 on June 1 (max 184, zone 2 from 110), 35 on June 12 and today (max 183, zone 2 from 109).
    const rows = [
      row('oura', '2026-06-01', { durationS: 60, hrSeries: steady(1, 109) }),
      row('oura', '2026-06-12', { durationS: 60, hrSeries: steady(1, 109) }),
    ];
    const z = zonesOver(rows, { kind: 'birthday', date: '1991-06-05' });
    expect(z.zones?.map((x) => x.from)).toEqual([0, 91, 109, 128, 146, 164]);
    expect(seconds(z)).toEqual([0, 60, 60, 0, 0, 0]);
    expect(seconds(zonesOver(rows, { kind: 'max', bpm: 183 }))).toEqual([0, 0, 120, 0, 0, 0]);
  });

  test('a gap longer than HR_SAMPLE_MAX_S and a sample past the end: the uncovered time is without heart rate', () => {
    const hrSeries: [number, number][] = [
      [0, 160],
      [600, 160],
      [700, 190],
    ];
    const z = zonesOver([row('oura', TODAY, { durationS: 650, hrSeries })], MAX_200);
    expect(seconds(z)).toEqual([0, 0, 0, 0, HR_SAMPLE_MAX_S + 50, 0]);
    expect(z.noHeartRateS).toBe(650 - HR_SAMPLE_MAX_S - 50);
    expect(z.totalS).toBe(650);
  });

  test('a workout without samples is all time without heart rate; one without duration or samples adds nothing', () => {
    const z = zonesOver(
      [row('peloton', TODAY, { durationS: 1800 }), row('peloton', TODAY, { durationS: null })],
      MAX_200,
    );
    expect(seconds(z)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(z).toMatchObject({ noHeartRateS: 1800, totalS: 1800 });
  });

  test('no max heart rate: no zones; sampled workouts are not counted as without heart rate', () => {
    const rows = [row('oura', TODAY, { durationS: 600, hrSeries: steady(10, 150) }), row('peloton', TODAY, { durationS: 1800 })];
    expect(zonesOver(rows, null)).toEqual({ zones: null, noHeartRateS: 1800, totalS: 1800 });
  });

  test('each range counts its own days, to today', () => {
    const rows = [
      row('oura', TODAY, { durationS: 600, hrSeries: steady(10, 150) }),
      row('oura', TODAY, { kind: 'Walking', durationS: 1200 }),
      row('oura', addDays(TODAY, -29), { durationS: 60, hrSeries: steady(1, 190) }),
      row('oura', addDays(TODAY, -30), { durationS: 600, hrSeries: steady(10, 190) }),
      row('oura', addDays(TODAY, 1), { durationS: 600, hrSeries: steady(10, 190) }),
    ];
    expect(zonesOver(rows, MAX_200)).toMatchObject({ noHeartRateS: 1200, totalS: 1860 });
    expect(seconds(zonesOver(rows, MAX_200))).toEqual([0, 0, 0, 600, 0, 60]);
    for (const range of ['90d', '1y', 'all'] as const) expect(seconds(zonesOver(rows, MAX_200, range))).toEqual([0, 0, 0, 600, 0, 660]);
  });
});

describe('cardioPage: distance this year', () => {
  function rec(db: Database, source: SourceId, vendorId: string, startedAt: string, distanceM: number) {
    upsertWorkoutSummary(db, {
      source,
      vendorId,
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 1_800_000).toISOString(),
      kind: 'cycling',
      workoutType: 'cardio',
      name: null,
      durationS: 1800,
      calories: null,
      distanceM,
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
    });
  }
  const total = (db: Database) => cardioPage(db, ['oura', 'peloton'], NOW).distance[0]?.points.at(-1)?.value;

  test('one session recorded by Peloton and Oura adds its distance once, as do two records of one source within a minute', () => {
    const db = tempDb();
    rec(db, 'peloton', 'p1', noonOf(TODAY), 10_000);
    rec(db, 'oura', 'o1', noonOf(TODAY), 9000);
    expect(total(db)).toBe(10_000);
    rec(db, 'peloton', 'p2', noonOf(weeksAgo(1)), 5000);
    rec(db, 'peloton', 'p2-copy', new Date(Date.parse(noonOf(weeksAgo(1))) + 30_000).toISOString(), 5000);
    expect(total(db)).toBe(15_000);
  });
});

describe('cardioPage', () => {
  function workout(
    db: Database,
    source: SourceId,
    vendorId: string,
    day: string,
    kind: string,
    workoutType: WorkoutType = 'cardio',
  ) {
    const start = noonOf(day);
    upsertWorkoutSummary(db, {
      source,
      vendorId,
      startedAt: start,
      endedAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
      kind,
      workoutType,
      name: null,
      durationS: 1800,
      calories: null,
      distanceM: null,
      avgHr: 140,
      maxHr: null,
      output: 280,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries: null,
      intensity: null,
    });
  }

  /** Three rides, each recorded by Peloton and Oura; three Oura walks; Tonal lifts; Withings walks. */
  function fixture(): Database {
    const db = tempDb();
    for (const n of [0, 1, 2]) {
      const day = weeksAgo(n);
      workout(db, 'peloton', `ride${n}`, day, 'cycling');
      workout(db, 'oura', `ride${n}`, day, 'cycling');
      workout(db, 'oura', `walk${n}`, addDays(day, -1), 'Walking');
      workout(db, 'tonal', `lift${n}`, day, 'Strength', 'strength');
      workout(db, 'withings', `w${n}`, addDays(day, -2), 'running');
    }
    return db;
  }
  const counts = (db: Database, connected: SourceId[]) =>
    cardioPage(db, connected, NOW).lines['30d'].perBeat.map((l) => [l.key, l.workouts]);

  test('one session recorded by Peloton and Oura counts once; no strength, no unconnected source', () => {
    const db = fixture();
    expect(counts(db, ['oura', 'peloton', 'tonal'])).toEqual([
      ['cycling', 3],
      ['walking', 3],
    ]);
    expect(counts(db, ['peloton'])).toEqual([['cycling', 3]]);
  });

  test('an unticked kind leaves the lines and the types, and comes back when ticked again', () => {
    const db = fixture();
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(cardioPage(db, ['oura'], NOW).types.map((t) => t.key)).toEqual(['cycling']);
    writeSettings(db, { excludedKinds: [] });
    expect(cardioPage(db, ['oura'], NOW).types.map((t) => t.key)).toEqual(['cycling', 'walking']);
  });

  test('heart rate zones read the same selection: one merged session once, strength and unticked kinds out', () => {
    const db = fixture();
    const zones = (connected: SourceId[]) => cardioPage(db, connected, NOW).heartRateZones['30d'];
    // No samples in the fixture: every counted minute is without heart rate. Within 30 days: weeks 0..2.
    expect(zones(['oura', 'peloton', 'tonal']).zones).toBeNull();
    expect(zones(['oura', 'peloton', 'tonal']).noHeartRateS).toBe(6 * 1800);
    writeSettings(db, { excludedKinds: ['walking'], maxHeartRate: MAX_200 });
    expect(zones(['oura', 'peloton', 'tonal'])).toMatchObject({ noHeartRateS: 3 * 1800, totalS: 3 * 1800 });
    expect(zones(['oura', 'peloton', 'tonal']).zones?.map((z) => z.seconds)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  test('nothing connected: no types and every line list empty, not an error', () => {
    const p = cardioPage(fixture(), [], NOW);
    expect(p.types).toEqual([]);
    expect(Object.values(p.lines).flatMap((ms) => Object.values(ms).flat())).toEqual([]);
  });
});

describe('cardioWorkoutTiles', () => {
  // Today and the 29 days before are the current window; the 30 before those, the previous.
  const over = (rows: CardioRow[], id: RangeId = '30d') =>
    cardRanges(TODAY).flatMap((r) => (r.id === id ? cardioWorkoutTiles(rows, r, TODAY) : []));
  const tiles = (rows: CardioRow[], id?: RangeId) => Object.fromEntries(over(rows, id).map((t) => [t.id, [t.value, t.change]]));

  test('each figure over the last 30 days against the 30 before; an impossible output left out; heart rate a mean', () => {
    const rows = [
      row('peloton', TODAY, { durationS: 1800, output: 300, avgHr: 140 }),
      row('oura', addDays(TODAY, -29), { kind: 'running', durationS: 1200, distanceM: 5000, avgHr: 150 }),
      row('peloton', addDays(TODAY, -30), { durationS: 3600, output: 400, avgHr: 130 }),
      // 2000 kJ in 30 minutes is over 1100 W: counted as a workout and its time, never as output.
      row('peloton', addDays(TODAY, -59), { durationS: 1800, output: 2000, avgHr: 120 }),
      row('peloton', addDays(TODAY, -60), { durationS: 9999, output: 999, avgHr: 99 }),
    ];
    expect(tiles(rows)).toEqual({
      time: [3000, -44],
      workouts: [2, 0],
      distance: [5000, null],
      output: [300, -25],
      avgHr: [145, 16],
    });
    expect(over(rows).map((t) => [t.id, t.unit, t.tone])).toEqual([
      ['time', 'seconds', 'normal'],
      ['workouts', 'count', 'normal'],
      ['distance', 'metres', 'normal'],
      ['output', 'kj', 'normal'],
      ['avgHr', 'bpm', 'neutral'],
    ]);
    // Two sources in the window: the strip still carries no per-source split.
    expect(over(rows).flatMap((t) => t.parts)).toEqual([]);
  });

  test('a longer range adds up more, against as long before; all time everything, against nothing', () => {
    const rows = [
      row('peloton', TODAY, { durationS: 600, output: 100, avgHr: 140 }),
      row('peloton', addDays(TODAY, -89), { durationS: 1200, output: 200, avgHr: 150 }),
      row('peloton', addDays(TODAY, -90), { durationS: 900, output: 150, avgHr: 130 }),
      row('peloton', addDays(TODAY, -180), { durationS: 300, output: 50, avgHr: 90 }),
    ];
    expect(tiles(rows, '90d')).toEqual({ time: [1800, 100], workouts: [2, 100], distance: [null, null], output: [300, 100], avgHr: [145, 12] });
    expect(tiles(rows, 'all')).toEqual({ time: [3000, null], workouts: [4, null], distance: [null, null], output: [500, null], avgHr: [127.5, null] });
  });

  test('a figure with data only before, or in neither window, is no value and no change; every tile is there', () => {
    const t = tiles([row('peloton', addDays(TODAY, -40), { durationS: 1800, distanceM: 10_000, avgHr: null })]);
    expect(t.distance).toEqual([null, null]);
    expect(t.output).toEqual([null, null]);
    expect(t.avgHr).toEqual([null, null]);
    expect(tiles([])).toEqual({ time: [null, null], workouts: [null, null], distance: [null, null], output: [null, null], avgHr: [null, null] });
  });
});

describe('cardioPage: the type filter and the figures', () => {
  function put(
    db: Database,
    source: SourceId,
    vendorId: string,
    day: string,
    kind: string,
    extra: { output?: number; distanceM?: number; hrSeries?: [number, number][]; workoutType?: WorkoutType } = {},
  ) {
    const start = noonOf(day);
    upsertWorkoutSummary(db, {
      source,
      vendorId,
      startedAt: start,
      endedAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
      kind,
      workoutType: extra.workoutType ?? 'cardio',
      name: null,
      durationS: 1800,
      calories: null,
      distanceM: extra.distanceM ?? null,
      avgHr: extra.hrSeries?.[0]?.[1] ?? 140,
      maxHr: null,
      output: extra.output ?? null,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries: extra.hrSeries ?? null,
      intensity: null,
    });
  }
  /**
   * Three Peloton rides and three Oura walks (with heart rate) in the last three weeks, an Oura
   * indoor ride (Ride too), a Peloton row and bike bootcamp (in no family) and a Tonal lift;
   * Oura's and Withings' resting heart rate.
   */
  function fixture(): Database {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    for (const n of [1, 2, 3]) {
      put(db, 'peloton', `ride${n}`, weeksAgo(n), 'cycling', { output: 300, hrSeries: steady(30, 150) });
      put(db, 'oura', `walk${n}`, addDays(weeksAgo(n), 2), 'walking', { distanceM: 3000, hrSeries: steady(30, 120) });
    }
    put(db, 'oura', 'indoor', addDays(weeksAgo(1), 3), 'indoorCycling');
    put(db, 'peloton', 'row', addDays(weeksAgo(1), 4), 'caesar', { output: 300 });
    put(db, 'peloton', 'bootcamp', addDays(weeksAgo(1), 5), 'bike_bootcamp', { output: 300 });
    put(db, 'tonal', 'lift', addDays(weeksAgo(1), 6), 'Strength', { workoutType: 'strength' });
    for (const [day, oura, withings] of [
      [TODAY, 52, 58],
      [addDays(TODAY, -40), 56, 60],
    ] as const) {
      upsertDailyScores(db, { source: 'oura', day, restingHr: oura, hrv: 40 });
      upsertDailyScores(db, { source: 'withings', day, restingHr: withings });
    }
    return db;
  }
  const CONNECTED: SourceId[] = ['oura', 'peloton', 'tonal', 'withings'];

  test('a family narrows every workout figure to its kinds; the body figure is the same', () => {
    const db = fixture();
    const all = cardioPage(db, CONNECTED, NOW);
    const bike = cardioPage(db, CONNECTED, NOW, 'bike');
    const count = (p: typeof all) => RANGES.map((r) => p.figures[r.id].workouts.find((t) => t.id === 'workouts')?.value);
    // Ride is the rides and the indoor ride; the row, the bike bootcamp and the lift are under All only.
    expect([count(all), count(bike)]).toEqual([Array(4).fill(9), Array(4).fill(4)]);
    expect([all.types.map((t) => t.key).sort(), bike.types.map((t) => t.key)]).toEqual([['cycling', 'walking'], ['cycling']]);
    const kinds = (p: typeof all) => [...new Set(p.effort?.weeks.flatMap((w) => w.workouts.map((x) => x.kind)))].sort();
    expect(kinds(all)).toEqual(['Strength', 'bike_bootcamp', 'caesar', 'cycling', 'indoorCycling', 'walking']);
    expect(kinds(bike)).toEqual(['cycling', 'indoorCycling']);
    // Only the walks have distance, 3 km each.
    expect([all, bike, cardioPage(db, CONNECTED, NOW, 'walk')].map((p) => p.distance[0]?.points.at(-1)?.value)).toEqual([9000, undefined, 9000]);
    expect([all.heartRateZones['30d'].totalS, bike.heartRateZones['30d'].totalS]).toEqual([9 * 1800, 4 * 1800]);
    for (const { id } of RANGES) {
      expect(bike.figures[id].body).toEqual(all.figures[id].body);
      expect(all.figures[id].body.map((t) => t.id)).toEqual(['restingHeartRate']);
    }
    expect(bike.filter).toEqual({ types: all.filter.types, type: 'bike' });
  });

  test("a family's weekly effort has the usual range of its own weeks", () => {
    const db = fixture();
    // Thirteen more weeks of a ride and a walk, so the last weeks have twelve before them.
    for (let n = 4; n <= 16; n++) {
      put(db, 'peloton', `ride${n}`, weeksAgo(n), 'cycling', { hrSeries: steady(30, 150) });
      put(db, 'oura', `walk${n}`, addDays(weeksAgo(n), 2), 'walking', { hrSeries: steady(30, 120) });
    }
    const last = (type?: string) => cardioPage(db, CONNECTED, NOW, type).effort?.weeks.at(-2);
    const [all, bike] = [last(), last('bike')];
    expect(all?.range).not.toBeNull();
    expect(bike?.effort).toBeLessThan(all?.effort ?? 0);
    expect(bike?.range?.high).toBeLessThan(all?.range?.high ?? 0);
  });

  test('only Run, Walk and Ride are offered, each only with data; anything else is every type', () => {
    const db = fixture();
    // A row and a bike bootcamp are there too, and offer nothing of their own.
    expect(cardioPage(db, CONNECTED, NOW).filter).toEqual({
      types: [
        { key: 'walk', label: 'Walk' },
        { key: 'bike', label: 'Ride' },
      ],
      type: null,
    });
    expect(cardioPage(db, ['peloton'], NOW).filter.types.map((t) => t.key)).toEqual(['bike']);
    for (const unknown of ['run', 'caesar', 'cycling', 'rowing']) {
      expect(cardioPage(db, CONNECTED, NOW, unknown)).toEqual(cardioPage(db, CONNECTED, NOW));
    }
  });

  test("resting heart rate is the range's mean of the source Settings ranks first, against the period before", () => {
    const db = fixture();
    const rhr = () => cardioPage(db, CONNECTED, NOW).figures['30d'].body[0];
    expect(rhr()).toMatchObject({ value: 52, change: -7, source: { id: 'oura' }, unit: 'bpm', tone: 'inverted' });
    // 90 days hold both readings, with none before them; all time has nothing before it.
    for (const range of ['90d', 'all'] as const) {
      expect(cardioPage(db, CONNECTED, NOW).figures[range].body[0]).toMatchObject({ value: 54, change: null });
    }
    writeSettings(db, { measureSources: { restingHeartRate: ['withings', 'oura'] } });
    expect(rhr()).toMatchObject({ value: 58, change: -3, source: { id: 'withings' } });
    expect(cardioPage(db, ['peloton'], NOW).figures['30d'].body).toEqual([]);
  });
});

describe('rollingMean', () => {
  test('each day averages the readings of the trailing window only; missed days are skipped, not 0', () => {
    expect(SIGNAL_SMOOTHING_DAYS).toBe(28);
    const points = [
      { day: addDays(TODAY, -28), value: 100 },
      { day: addDays(TODAY, -27), value: 50 },
      { day: TODAY, value: 20 },
    ];
    // 28 days back is out of today's window, 27 days back is in; the 26 days between have no reading.
    expect(rollingMean(points, 28)).toEqual([
      { day: addDays(TODAY, -28), value: 100 },
      { day: addDays(TODAY, -27), value: 75 },
      { day: TODAY, value: 35 },
    ]);
    expect(rollingMean([], 28)).toEqual([]);
  });
});

describe('usualDailyRanges', () => {
  /** Readings on the given days before today, each valued by its place in the list. */
  const on = (daysAgo: number[]) => daysAgo.map((n, i) => ({ day: addDays(TODAY, -n), value: i }));
  const from = (first: number, last: number) => Array.from({ length: first - last + 1 }, (_, i) => first - i);

  test('the middle half of the 60 days before, the day itself left out', () => {
    expect([USUAL_RANGE.low, USUAL_RANGE.high, USUAL_RANGE.days]).toEqual([0.25, 0.75, 60]);
    const upTo = (first: number) => usualDailyRanges([...on(from(first, 1)), { day: TODAY, value: 1000 }]).at(-1);
    // Sixty readings valued 0 to 59; a 61st, 61 days back, would shift both ends but is out: 1 to 60.
    expect(upTo(60)).toEqual({ low: 14.75, high: 44.25 });
    expect(upTo(61)).toEqual({ low: 15.75, high: 45.25 });
  });

  test(`none until there are ${USUAL_RANGE.minReadings} readings; missed days are skipped, not 0`, () => {
    // Every other day, so 30 readings span the 60 days.
    const spread = Array.from({ length: 30 }, (_, i) => 60 - 2 * i);
    expect(usualDailyRanges(on([...spread, 0])).at(-1)).toEqual({ low: 7.25, high: 21.75 });
    expect(usualDailyRanges(on([...spread.slice(1), 0]))).toEqual(Array(30).fill(null));
    expect(usualDailyRanges([])).toEqual([]);
  });
});

describe('cardioSignalFigures', () => {
  /** A reading every day for 200 days up to today, `at(i)` on day i (0 the oldest). */
  const daily = (at: (i: number) => number, source: SourceId = 'oura'): NonNullable<SignalSeries> => ({
    values: Array.from({ length: 200 }, (_, i) => ({ day: addDays(TODAY, i - 199), source, value: at(i) })),
    sources: [source],
  });
  const restingHr = daily((i) => 60 - i * 0.05);
  const hrv = daily((i) => 40 + i * 0.1);

  test('resting heart rate falling reads as better (inverted), HRV rising as better (normal)', () => {
    const f = cardioSignalFigures({ restingHeartRate: restingHr, hrv, vo2Max: null }, TODAY);
    const [rhr, h] = f.signals;
    expect(rhr).toMatchObject({ id: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm', tone: 'inverted', source: null });
    expect(h).toMatchObject({ id: 'hrv', label: 'HRV', unit: 'ms', tone: 'normal' });
    expect(rhr?.change['90d'].change).toBeLessThan(0);
    expect(h?.change['90d'].change).toBeGreaterThan(0);
    // The last smoothed value: the mean of the last 28 days' readings (days 172..199).
    expect(rhr?.points.at(-1)?.value).toBeCloseTo(60 - 0.05 * 185.5, 6);
  });

  test("a range's first point already averages the 27 days before the range", () => {
    const f = cardioSignalFigures({ restingHeartRate: restingHr, hrv: null, vo2Max: null }, TODAY);
    const since = f.ranges.find((r) => r.id === '90d')?.since ?? '';
    expect(since).toBe(addDays(TODAY, -89));
    const first = f.signals[0]?.points.find((p) => p.day >= since);
    // Day 110 is the range's first day; its mean covers days 83..110.
    // Its usual range is of the daily readings of days 50..109, all before the range.
    expect(first).toEqual({
      day: since,
      value: expect.closeTo(60 - 0.05 * 96.5, 6),
      range: { low: expect.closeTo(60 - 0.05 * 94.25, 6), high: expect.closeTo(60 - 0.05 * 64.75, 6) },
    });
    // Every reading is a point, and all time's change is from the first of them.
    expect(f.signals[0]?.points).toHaveLength(200);
  });

  test('all time: readings older than a year are points too, and its change runs from the first', () => {
    const long: NonNullable<SignalSeries> = {
      values: [500, 400, 0].map((n, i) => ({ day: addDays(TODAY, -n), source: 'oura' as const, value: [80, 70, 60][i] ?? 0 })),
      sources: ['oura'],
    };
    const [rhr] = cardioSignalFigures({ restingHeartRate: long, hrv: null, vo2Max: null }, TODAY).signals;
    expect(rhr?.points).toHaveLength(3);
    expect(rhr?.change).toMatchObject({ '1y': { change: -14, against: 'start' }, all: { change: -25, against: 'first' } });
  });

  test('VO2 max present: its newest reading as sent and its change; absent: null, the signals still there', () => {
    const vo2Max: NonNullable<SignalSeries> = {
      values: [
        { day: addDays(TODAY, -120), source: 'oura', value: 40 },
        { day: addDays(TODAY, -10), source: 'oura', value: 44 },
      ],
      sources: ['oura'],
    };
    const present = cardioSignalFigures({ restingHeartRate: restingHr, hrv, vo2Max }, TODAY);
    expect(present.vo2Max).toEqual({
      latest: { day: addDays(TODAY, -10), value: 44 },
      change: {
        '30d': { change: 10, against: 'start' },
        '90d': { change: 10, against: 'start' },
        '1y': { change: 10, against: 'first' },
        all: { change: 10, against: 'first' },
      },
      source: null,
    });
    const absent = cardioSignalFigures({ restingHeartRate: restingHr, hrv, vo2Max: null }, TODAY);
    expect(absent.vo2Max).toBeNull();
    expect(absent.signals.map((s) => s.id)).toEqual(['restingHeartRate', 'hrv']);
  });
});

describe('cardioSignals', () => {
  test.each([
    [[], false],
    [['withings'], false],
    [['oura'], true],
    [['oura', 'withings'], true],
  ] as [SourceId[], boolean][])('Oura rows only, connected %j: present is %p, never an error', (connected, present) => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: addDays(TODAY, -1), restingHr: 54, hrv: 42 });
    upsertDailyScores(db, { source: 'oura', day: TODAY, restingHr: 52, hrv: 44 });
    const s = cardioSignals(db, connected, NOW);
    expect(s !== null).toBe(present);
    if (s) {
      expect(s.signals.map((x) => [x.id, x.points.at(-1)?.value])).toEqual([
        ['restingHeartRate', 53],
        ['hrv', 43],
      ]);
      expect(s.vo2Max).toBeNull();
    }
  });

  test("Settings' measure order decides which source counts, and the source is named", () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: TODAY, restingHr: 52 });
    upsertDailyScores(db, { source: 'withings', day: TODAY, restingHr: 58 });
    const connected: SourceId[] = ['oura', 'withings'];
    expect(cardioSignals(db, connected, NOW)?.signals[0]).toMatchObject({ points: [{ value: 52 }], source: { id: 'oura' } });
    writeSettings(db, { measureSources: { restingHeartRate: ['withings', 'oura'] } });
    expect(cardioSignals(db, connected, NOW)?.signals[0]).toMatchObject({ points: [{ value: 58 }], source: { id: 'withings', label: 'Withings' } });
  });
});
