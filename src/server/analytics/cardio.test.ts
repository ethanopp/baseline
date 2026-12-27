import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, openDb, upsertWorkoutSummary, weekStart } from '../db';
import { type MaxHeartRate, writeSettings } from '../settings';
import { CARDIO_ZONES } from './cardio-zones';
import type { SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import {
  CARDIO_WEEKS,
  CHART_WEEKS,
  type CardioRow,
  RECENT_CARDIO,
  cardioEffort,
  cardioFigures,
  cardioPage,
  cardioScore,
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

  test('without a max heart rate only Peloton scores count', () => {
    const latest = weeklyEffort(rows(), null, TODAY).at(-1);
    expect(latest?.effort).toBe(150);
    expect(latest?.workouts.map((w) => w.effort)).toEqual([150, null, null]);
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
    }: { workoutType?: WorkoutType; kind?: string; hrSeries?: [number, number][] | null } = {},
  ) {
    const start = noonOf(day);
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
    workout(db, 'peloton', LAST, 5, { kind: 'Walking' });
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
  /** TODAY is a Sunday, so this week holds only today; the chart's first week is 11 Sundays back. */
  const at = (day: string, time: string) => new Date(`${day}T${time}:00`).toISOString();
  const LABELS = new Map([
    ['cycling', 'Cycling'],
    ['running', 'Running'],
    ['walking', 'Walking'],
  ]);

  /** Oura and Peloton cardio over the last year; only Peloton reports output. */
  function fixture(): CardioRow[] {
    return [
      // Today, in the week in progress.
      row('peloton', TODAY, null, { kind: 'Cycling', durationS: 1800, output: 300, name: 'Ride' }),
      // Saturday 23:00 and Sunday 00:30: adjacent weeks.
      row('oura', addDays(TODAY, -8), null, { startedAt: at(addDays(TODAY, -8), '23:00'), kind: 'running', durationS: 1200 }),
      row('oura', addDays(TODAY, -7), null, { startedAt: at(addDays(TODAY, -7), '00:30'), kind: 'cycling', durationS: 600 }),
      row('peloton', addDays(TODAY, -7), null, { kind: 'Cycling', durationS: 2400, output: 450 }),
      // 40 days ago: in 90 days and 1 year, not 30.
      row('oura', addDays(TODAY, -40), null, { kind: 'walking', durationS: 3600 }),
      // 200 days ago: only in 1 year, and long before the 12 weeks.
      row('oura', addDays(TODAY, -200), null, { kind: 'walking', durationS: 7200 }),
      // No known duration: counted per week, left out of discipline time.
      row('oura', weeksAgo(3), null, { kind: 'running', durationS: null }),
    ];
  }

  test('(a) workouts per week: 12 Sunday weeks ending with this one, Saturday night and Sunday morning apart', () => {
    const page = cardioFigures(fixture(), LABELS, TODAY);
    expect(page.weeks).toHaveLength(CARDIO_WEEKS);
    expect(page.weeks[0]).toMatchObject({ start: weeksAgo(CARDIO_WEEKS - 1), end: addDays(weeksAgo(CARDIO_WEEKS - 1), 6) });
    const counts = Object.fromEntries(page.weeks.map((w) => [w.start, w.workouts]));
    expect(counts).toEqual({
      ...Object.fromEntries(page.weeks.map((w) => [w.start, 0])),
      [TODAY]: 1,
      [weeksAgo(1)]: 2,
      [weeksAgo(2)]: 1,
      [weeksAgo(3)]: 1,
      [weekStart(addDays(TODAY, -40))]: 1,
    });
    // The workout 200 days ago is before the first week.
    expect(page.weeks.reduce((n, w) => n + w.workouts, 0)).toBe(6);
  });

  test('(b) output per week sums the workouts that report it; a week with none has no output', () => {
    const page = cardioFigures(fixture(), LABELS, TODAY);
    expect(page.hasOutput).toBe(true);
    expect(page.weeks.map((w) => w.output)).toEqual([...Array(CARDIO_WEEKS - 2).fill(null), 450, 300]);
  });

  test('(b) no workout reports output: no output anywhere, never zeros', () => {
    const page = cardioFigures(
      fixture().map((r) => ({ ...r, output: null })),
      LABELS,
      TODAY,
    );
    expect(page.hasOutput).toBe(false);
    expect(page.weeks.every((w) => w.output === null)).toBe(true);
  });

  test("(c) time per discipline differs per range, longest first; 'Cycling' and 'cycling' are one", () => {
    const page = cardioFigures(fixture(), LABELS, TODAY);
    expect(page.ranges.map((r) => [r.id, r.since])).toEqual([
      ['30d', addDays(TODAY, -29)],
      ['90d', addDays(TODAY, -89)],
      ['1y', addDays(TODAY, -364)],
    ]);
    expect(page.disciplines['30d']).toEqual([
      { key: 'cycling', label: 'Cycling', durationS: 4800, workouts: 3 },
      { key: 'running', label: 'Running', durationS: 1200, workouts: 2 },
    ]);
    expect(page.disciplines['90d']).toEqual([
      { key: 'cycling', label: 'Cycling', durationS: 4800, workouts: 3 },
      { key: 'walking', label: 'Walking', durationS: 3600, workouts: 1 },
      { key: 'running', label: 'Running', durationS: 1200, workouts: 2 },
    ]);
    expect(page.disciplines['1y']).toEqual([
      { key: 'walking', label: 'Walking', durationS: 10800, workouts: 2 },
      { key: 'cycling', label: 'Cycling', durationS: 4800, workouts: 3 },
      { key: 'running', label: 'Running', durationS: 1200, workouts: 2 },
    ]);
  });

  test('(d) the 20 newest, newest first, from every source', () => {
    const rows = Array.from({ length: RECENT_CARDIO + 1 }, (_, i) =>
      row(i % 2 ? 'oura' : 'peloton', addDays(TODAY, -i), null, { kind: 'cycling' }),
    );
    const recent = cardioFigures(rows, LABELS, TODAY).recent;
    expect(recent.map((r) => r.id)).toEqual(rows.slice(0, RECENT_CARDIO).map((r) => r.id));
    expect(recent[0]).toMatchObject({ source: 'peloton', sourceLabel: 'Peloton', name: 'Cycling', discipline: 'Cycling' });
    expect(recent[1]).toMatchObject({ source: 'oura', sourceLabel: 'Oura' });
    // A source's title is kept; a kind missing from the labels is shown as its Title Case label.
    const [titled, bare] = cardioFigures(
      [
        row('peloton', TODAY, null, { kind: 'running', name: '30 min Hip Hop Run' }),
        row('oura', addDays(TODAY, -1), null, { kind: 'stairClimbing' }),
      ],
      LABELS,
      TODAY,
    ).recent;
    expect(titled).toMatchObject({ name: '30 min Hip Hop Run', discipline: 'Running' });
    expect(bare).toMatchObject({ name: 'Stair Climbing', discipline: 'Stair Climbing' });
  });
});

describe('cardioPage', () => {
  function workout(db: Database, source: SourceId, vendorId: string, day: string, kind: string, workoutType: WorkoutType = 'cardio') {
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
      avgHr: null,
      maxHr: null,
      output: source === 'peloton' ? 200 : null,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: null,
      volumeKg: null,
      hrSeries: null,
      intensity: null,
    });
  }

  function fixture(): Database {
    const db = tempDb();
    workout(db, 'oura', 'run', TODAY, 'running');
    workout(db, 'oura', 'walk', addDays(weeksAgo(1), 1), 'Walking');
    workout(db, 'peloton', 'ride', weeksAgo(1), 'cycling');
    workout(db, 'tonal', 'lift', weeksAgo(1), 'Strength', 'strength');
    workout(db, 'withings', 'w', weeksAgo(1), 'walking');
    return db;
  }
  const ids = (db: Database, connected: SourceId[]) => cardioPage(db, connected, NOW).recent.map((r) => r.id);

  test('counted cardio records of connected sources only: no strength, no unconnected source', () => {
    const db = fixture();
    expect(ids(db, ['oura', 'peloton', 'tonal'])).toEqual(['oura:run', 'oura:walk', 'peloton:ride']);
    expect(ids(db, ['oura'])).toEqual(['oura:run', 'oura:walk']);
  });

  test('an unticked kind leaves all four parts, and comes back when ticked again', () => {
    const db = fixture();
    const connected: SourceId[] = ['oura', 'peloton'];
    writeSettings(db, { excludedKinds: ['walking'] });
    const page = cardioPage(db, connected, NOW);
    expect(page.weeks.slice(-2).map((w) => [w.workouts, w.output])).toEqual([
      [1, 200],
      [1, null],
    ]);
    for (const r of page.ranges) expect(page.disciplines[r.id].map((d) => d.key)).toEqual(['cycling', 'running']);
    expect(page.recent.map((r) => r.id)).toEqual(['oura:run', 'peloton:ride']);
    writeSettings(db, { excludedKinds: [] });
    expect(cardioPage(db, connected, NOW).weeks.at(-2)?.workouts).toBe(2);
  });

  test('nothing connected: 12 empty weeks, no output, empty lists', () => {
    const page = cardioPage(fixture(), [], NOW);
    expect(page.weeks).toHaveLength(CARDIO_WEEKS);
    expect(page.weeks.every((w) => w.workouts === 0 && w.output === null)).toBe(true);
    expect(page.hasOutput).toBe(false);
    expect(Object.values(page.disciplines).flat()).toEqual([]);
    expect(page.recent).toEqual([]);
  });
});
