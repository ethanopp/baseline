import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, openDb, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { type MaxHeartRate, writeSettings } from '../settings';
import { CARDIO_ZONES } from './cardio-zones';
import type { SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import {
  CHART_WEEKS,
  type CardioPage,
  type CardioRangeId,
  type CardioRow,
  FITNESS_MIN_WORKOUTS,
  type FitnessMetricId,
  SIGNAL_SMOOTHING_DAYS,
  type SignalSeries,
  cardioEffort,
  cardioFigures,
  cardioPage,
  cardioScore,
  cardioSignalFigures,
  cardioSignals,
  rollingMean,
  statusOf,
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
/** A counted workout of one record; its effort is its own source's. */
const row = (source: SourceId, day: string, effort: number | null, extra: Partial<CardioRow> = {}): CardioRow => ({
  id: `${source}:${source}-${++seq}`,
  source,
  startedAt: noonOf(day),
  name: null,
  kind: 'cycling',
  durationS: 2700,
  distanceM: null,
  avgHr: 132,
  output: null,
  effort,
  effortSource: effort === null ? null : source,
  hrSeries: null,
  ...extra,
});

/** A sample every 5 s over `minutes`, all at `bpm`: dense, as Peloton's graph. */
const steady = (minutes: number, bpm: number): [number, number][] =>
  Array.from({ length: (minutes * 60) / 5 }, (_, i) => [i * 5, bpm]);
const MAX_200: MaxHeartRate = { kind: 'max', bpm: 200 };
const [{ perMinute: Z1 }, { perMinute: Z2 }, { perMinute: Z3 }, { perMinute: Z4 }] = CARDIO_ZONES;
/** A score to 6 places, so time-in-zone sums compare without float noise; null stays null. */
function r6(n: number): number;
function r6(n: number | null): number | null;
function r6(n: number | null): number | null {
  return n === null ? null : Math.round(n * 1e6) / 1e6;
}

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

describe('cardioScore', () => {
  test("Peloton's own score where Peloton gave one, whatever its heart rate", () => {
    expect(cardioScore(row('peloton', TODAY, 412, { hrSeries: steady(45, 190) }), MAX_200)).toBe(412);
  });

  test("otherwise Peloton's formula on heart rate, for any source; another source's effort is not counted", () => {
    const oura = row('oura', TODAY, 7, { durationS: 1800, hrSeries: steady(30, 160) });
    expect(cardioScore(oura, MAX_200)).toBeCloseTo(30 * Z3, 10);
    expect(cardioScore({ ...oura, source: 'peloton', effort: null, effortSource: null }, MAX_200)).toBeCloseTo(30 * Z3, 10);
  });

  test('no heart-rate samples, or no max heart rate: not scored (null, never 0)', () => {
    expect(cardioScore(row('oura', TODAY, null), MAX_200)).toBeNull();
    expect(cardioScore(row('oura', TODAY, null, { hrSeries: [] }), MAX_200)).toBeNull();
    expect(cardioScore(row('oura', TODAY, null, { hrSeries: steady(30, 160) }), null)).toBeNull();
  });

  test("a birthday between two workouts: each is scored with its own day's max heart rate", () => {
    // Born 1986-06-05: 181 (220 − 39) on Jun 2, 180 (220 − 40) on Jun 9. 153 bpm is 84.5% of 181 but 85% of 180.
    const birthday: MaxHeartRate = { kind: 'birthday', date: '1986-06-05' };
    const ride = (day: string) => row('oura', day, null, { durationS: 600, hrSeries: steady(10, 153) });
    expect(cardioScore(ride('2026-06-02'), birthday)).toBeCloseTo(10 * Z3, 10);
    expect(cardioScore(ride('2026-06-09'), birthday)).toBeCloseTo(10 * Z4, 10);
  });
});

describe('weeklyEffort', () => {
  /** The latest week charted: the last complete one before today's. */
  const LAST = weeksAgo(1);
  // An early Oura record with an effort of its own and no heart rate (not scored), four weeks of
  // 1000, then twelve Peloton weeks where week k has (k+1)·10 (week 5 as two rides of 30, week 7
  // with nothing), then the last complete week: a ride of 150 beside an Oura walk with no heart
  // rate and an Oura ride scored from heart rate. This week's ride is still in progress and never charted.
  function rows(): CardioRow[] {
    const out: CardioRow[] = [row('oura', weeksAgo(20), 500)];
    for (let n = 17; n >= 14; n--) out.push(row('peloton', addDays(weeksAgo(n), 1), 1000));
    for (let k = 0; k < 12; k++) {
      const sunday = weeksAgo(13 - k);
      if (k === 7) continue;
      if (k === 5) out.push(row('peloton', sunday, 30), row('peloton', addDays(sunday, 6), 30));
      else out.push(row('peloton', addDays(sunday, 2), (k + 1) * 10));
    }
    out.push(row('oura', addDays(LAST, 1), 999, { name: 'Evening walk', kind: 'walking', avgHr: null }));
    out.push(row('oura', addDays(LAST, 2), null, { name: 'Outdoor ride', durationS: 1800, hrSeries: steady(30, 140) }));
    out.push(row('peloton', LAST, 150, { name: '45 min Ride' }));
    out.push(row('peloton', TODAY, 400, { name: 'Ride in progress' }));
    return out;
  }
  /** Seen on a Thursday, four days into the week in progress. */
  const weeks = () =>
    weeklyEffort(rows(), MAX_200, addDays(TODAY, 4)).map((w) => ({
      ...w,
      effort: r6(w.effort),
      workouts: w.workouts.map((x) => ({ ...x, effort: r6(x.effort) })),
    }));
  const OURA_RIDE = r6(30 * Z2);

  test('weeks run from the first scored workout to the last complete week, Sunday to Saturday', () => {
    const w = weeks();
    expect(w.map((x) => x.start)).toEqual(Array.from({ length: 17 }, (_, i) => weeksAgo(17 - i)));
    expect(w.at(-1)).toMatchObject({ start: '2026-06-07', end: '2026-06-13' });
    expect(w.flatMap((x) => x.workouts).map((x) => x.name)).not.toContain('Ride in progress');
  });

  test('sums the scores; two rides add up; a week without cardio is 0', () => {
    expect(weeks().map((x) => x.effort)).toEqual([
      1000, 1000, 1000, 1000, 10, 20, 30, 40, 50, 60, 70, 0, 90, 100, 110, 120, r6(150 + OURA_RIDE),
    ]);
    expect(weeks()[9]?.workouts).toHaveLength(2);
    expect(weeks()[11]?.workouts).toEqual([]);
  });

  test("Peloton's score and a heart-rate score add up in one week; a workout without heart rate is listed unscored", () => {
    const latest = weeks().at(-1);
    expect(latest?.workouts.map((w) => [w.source, w.name, w.effort, w.avgHr])).toEqual([
      ['peloton', '45 min Ride', 150, 132],
      ['oura', 'Evening walk', null, null],
      ['oura', 'Outdoor ride', OURA_RIDE, 132],
    ]);
  });

  test("the latest week's range is the middle half of only the 12 weeks just before it, and it is above", () => {
    const latest = weeks().at(-1);
    // The four weeks of 1000 are more than 12 back, so they are outside the window.
    expect(latest?.range).toEqual({ low: 27.5, high: 92.5 });
    expect(latest?.status).toBe('above');
    // Fewer than 12 weeks before: no range and no word.
    expect(weeks()[11]).toMatchObject({ range: null, status: null });
  });

  test('on a Sunday the chart ends with the week just finished, not an empty new one', () => {
    const latest = weeklyEffort(rows(), MAX_200, TODAY).at(-1);
    expect(latest?.start).toBe(LAST);
    expect(latest?.effort).toBeCloseTo(150 + OURA_RIDE, 6);
  });

  test('nothing scored: no weeks', () => {
    expect(weeklyEffort([row('oura', LAST, 500)], MAX_200, TODAY)).toEqual([]);
    expect(weeklyEffort([], MAX_200, TODAY)).toEqual([]);
  });

  test('at most CHART_WEEKS weeks; the oldest shown still has a range from the weeks before it', () => {
    const w = weeklyEffort([row('peloton', '2020-01-01', 100)], MAX_200, TODAY);
    expect(w).toHaveLength(CHART_WEEKS);
    expect(w[0]).toMatchObject({ start: weeksAgo(CHART_WEEKS), effort: 0, range: { low: 0, high: 0 }, status: 'within' });
  });
});

describe('cardioEffort', () => {
  function workout(
    db: Database,
    source: SourceId,
    day: string,
    effort: number | null,
    {
      workoutType = 'cardio',
      kind = workoutType === 'cardio' ? 'cycling' : 'strength_training',
      hrSeries = null,
      hoursLater = 0,
    }: { workoutType?: WorkoutType; kind?: string; hrSeries?: [number, number][] | null; hoursLater?: number } = {},
  ) {
    const start = new Date(Date.parse(noonOf(day)) + hoursLater * 3_600_000).toISOString();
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
      intensity: null,
    });
  }

  /** A day in the last complete week, the latest the chart shows. */
  const LAST = weeksAgo(1);
  const sums = (db: Database, connected: SourceId[]) =>
    cardioEffort(db, connected, NOW)?.weeks.map((w) => [w.start, r6(w.effort)]);

  test('absent when no workout is scored or has heart rate', () => {
    const db = tempDb();
    workout(db, 'oura', LAST, null);
    expect(cardioEffort(db, ['oura'], NOW)).toBeNull();
    workout(db, 'peloton', LAST, 300);
    expect(cardioEffort(db, ['oura'], NOW)).toBeNull();
    expect(cardioEffort(db, [], NOW)).toBeNull();
  });

  test('absent while the only scores are in the week still in progress', () => {
    const db = tempDb();
    workout(db, 'peloton', TODAY, 300);
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'oura', TODAY, null, { hrSeries: steady(30, 160) });
    expect(cardioEffort(db, ['oura', 'peloton'], NOW)).toBeNull();
  });

  test('Peloton scores and Oura heart-rate scores share the chart; strength workouts are never listed', () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'oura', addDays(LAST, 1), null, { hrSeries: steady(30, 120) });
    workout(db, 'peloton', weeksAgo(2), 200);
    workout(db, 'peloton', LAST, 300);
    workout(db, 'peloton', LAST, 400, { workoutType: 'strength' });
    const chart = cardioEffort(db, ['oura', 'peloton'], NOW);
    expect(chart?.needsMaxHeartRate).toBe(false);
    expect(chart?.weeks.map((w) => [w.start, r6(w.effort)])).toEqual([
      [weeksAgo(2), 200],
      [LAST, r6(300 + 30 * Z1)],
    ]);
    expect(chart?.weeks.at(-1)?.workouts.map((w) => [w.source, r6(w.effort)])).toEqual([
      ['peloton', 300],
      ['oura', r6(30 * Z1)],
    ]);
  });

  test("one session recorded by Peloton and Oura counts once, with Peloton's score", () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: MAX_200 });
    workout(db, 'peloton', LAST, 300, { hrSeries: steady(30, 160) });
    workout(db, 'oura', LAST, null, { hrSeries: steady(30, 160) });
    const week = cardioEffort(db, ['oura', 'peloton'], NOW)?.weeks.at(-1);
    expect(week?.effort).toBe(300);
    expect(week?.workouts).toHaveLength(1);
  });

  test('without a max heart rate a workout with heart rate makes the card ask for one', () => {
    const db = tempDb();
    workout(db, 'oura', LAST, null, { hrSeries: steady(30, 160) });
    expect(cardioEffort(db, ['oura'], NOW)).toEqual({ weeks: [], needsMaxHeartRate: true });
    workout(db, 'peloton', weeksAgo(2), 200);
    const chart = cardioEffort(db, ['oura', 'peloton'], NOW);
    expect(chart?.needsMaxHeartRate).toBe(true);
    expect(chart?.weeks.at(-1)?.workouts.map((w) => w.effort)).toEqual([null]);
  });

  test('an unticked kind leaves the weekly effort and the list, and comes back when ticked again', () => {
    const db = tempDb();
    workout(db, 'peloton', weeksAgo(2), 10);
    workout(db, 'peloton', LAST, 20);
    workout(db, 'peloton', LAST, 5, { kind: 'Walking', hoursLater: 2 });
    const last = () => {
      const week = cardioEffort(db, ['peloton'], NOW)?.weeks.at(-1);
      return [week?.effort, week?.workouts.map((w) => w.kind)];
    };
    expect(last()).toEqual([25, ['cycling', 'Walking']]);
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(last()).toEqual([20, ['cycling']]);
    writeSettings(db, { excludedKinds: [] });
    expect(last()).toEqual([25, ['cycling', 'Walking']]);
  });

  test('scored on read: history, the effort ranking and the max heart rate need no sync; Oura effort never counts', () => {
    const db = tempDb();
    workout(db, 'oura', weeksAgo(2), 7, { hrSeries: steady(30, 160) });
    workout(db, 'peloton', weeksAgo(3), 200);
    workout(db, 'peloton', LAST, 300);
    expect(sums(db, ['oura', 'peloton'])).toEqual([
      [weeksAgo(3), 200],
      [weeksAgo(2), 0],
      [LAST, 300],
    ]);
    writeSettings(db, { maxHeartRate: MAX_200 });
    const scored = [
      [weeksAgo(3), 200],
      [weeksAgo(2), r6(30 * Z3)],
      [LAST, 300],
    ];
    expect(sums(db, ['oura', 'peloton'])).toEqual(scored);
    writeSettings(db, { measureSources: { effort: ['peloton', 'oura'] } });
    expect(sums(db, ['oura', 'peloton'])).toEqual(scored);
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
    row('peloton', ago(daysAgo), null, { kind, output, avgHr, ...extra });
  const page = (rows: CardioRow[]) => cardioFigures(rows, LABELS, TODAY);
  const points = (p: CardioPage, range: CardioRangeId, metric: FitnessMetricId) =>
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
    ]);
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

  test('nothing connected: no types and every line list empty, not an error', () => {
    const p = cardioPage(fixture(), [], NOW);
    expect(p.types).toEqual([]);
    expect(Object.values(p.lines).flatMap((ms) => Object.values(ms).flat())).toEqual([]);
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
    expect(rhr?.change['90d']).toBeLessThan(0);
    expect(h?.change['90d']).toBeGreaterThan(0);
    // The last smoothed value: the mean of the last 28 days' readings (days 172..199).
    expect(rhr?.latest).toBeCloseTo(60 - 0.05 * 185.5, 6);
  });

  test("a range's first point already averages the 27 days before the range", () => {
    const f = cardioSignalFigures({ restingHeartRate: restingHr, hrv: null, vo2Max: null }, TODAY);
    const since = f.ranges.find((r) => r.id === '90d')?.since ?? '';
    expect(since).toBe(addDays(TODAY, -89));
    const first = f.signals[0]?.points.find((p) => p.day >= since);
    // Day 110 is the range's first day; its mean covers days 83..110.
    expect(first).toEqual({ day: since, value: expect.closeTo(60 - 0.05 * 96.5, 6) });
    // The chart holds the longest range: here the whole history, which is shorter.
    expect(f.signals[0]?.points).toHaveLength(200);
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
      change: { '30d': 10, '90d': 10, '1y': 10 },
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
      expect(s.signals.map((x) => [x.id, x.latest])).toEqual([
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
    expect(cardioSignals(db, connected, NOW)?.signals[0]).toMatchObject({ latest: 52, source: { id: 'oura' } });
    writeSettings(db, { measureSources: { restingHeartRate: ['withings', 'oura'] } });
    expect(cardioSignals(db, connected, NOW)?.signals[0]).toMatchObject({ latest: 58, source: { id: 'withings', label: 'Withings' } });
  });
});
