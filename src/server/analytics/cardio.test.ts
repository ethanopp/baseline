import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';
import type { WorkoutType } from '../workout-types';
import { CHART_WEEKS, type CardioRow, cardioEffort, statusOf, usualRange, weeklyEffort } from './cardio';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-cardio-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A Monday, server-local noon. */
const NOW = new Date(2026, 5, 15, 12);
const TODAY = '2026-06-15';
/** Server-local noon on a day, as stored. */
const noonOf = (day: string) => new Date(`${day}T12:00:00`).toISOString();
/** The Monday n weeks before this one. */
const weeksAgo = (n: number) => addDays(TODAY, -7 * n);

let seq = 0;
const row = (source: SourceId, day: string, effort: number | null, extra: Partial<CardioRow> = {}): CardioRow => ({
  source,
  vendorId: `${source}-${++seq}`,
  startedAt: noonOf(day),
  name: null,
  kind: 'cycling',
  durationS: 2700,
  avgHr: 132,
  effort,
  ...extra,
});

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
  // Twelve weeks of Peloton efforts before this one: week k has (k+1)·10, week 5 as two rides of
  // 30, week 7 with nothing. Then this week a ride of 150 beside an Oura walk Peloton does not cover.
  function rows(): CardioRow[] {
    const out: CardioRow[] = [row('oura', weeksAgo(20), 500)];
    for (let k = 0; k < 12; k++) {
      const monday = weeksAgo(12 - k);
      if (k === 7) continue;
      if (k === 5) out.push(row('peloton', monday, 30), row('peloton', addDays(monday, 6), 30));
      else out.push(row('peloton', addDays(monday, 2), (k + 1) * 10));
    }
    out.push(row('oura', addDays(TODAY, 1), 999, { name: 'Evening walk', kind: 'walking', avgHr: null }));
    out.push(row('peloton', TODAY, 150, { name: '45 min Ride' }));
    return out;
  }
  const weeks = () => weeklyEffort(rows(), 'peloton', addDays(TODAY, 3), weeksAgo(12));

  test('weeks run from the first effort to this week, Monday to Sunday', () => {
    const w = weeks();
    expect(w.map((x) => x.start)).toEqual(Array.from({ length: 13 }, (_, i) => weeksAgo(12 - i)));
    expect(w.at(-1)).toMatchObject({ start: TODAY, end: '2026-06-21' });
  });

  test('sums the chart source; two rides add up; a week without cardio is 0', () => {
    expect(weeks().map((x) => x.effort)).toEqual([10, 20, 30, 40, 50, 60, 70, 0, 90, 100, 110, 120, 150]);
    expect(weeks()[5]?.workouts).toHaveLength(2);
    expect(weeks()[7]?.workouts).toEqual([]);
  });

  test('a workout the chart source does not cover is listed without an effort and not summed', () => {
    const latest = weeks().at(-1);
    expect(latest?.effort).toBe(150);
    expect(latest?.workouts.map((w) => [w.source, w.name, w.effort, w.avgHr])).toEqual([
      ['peloton', '45 min Ride', 150, 132],
      ['oura', 'Evening walk', null, null],
    ]);
  });

  test("this week's range is the middle half of the 12 before it, and it is above", () => {
    const latest = weeks().at(-1);
    expect(latest?.range).toEqual({ low: 27.5, high: 92.5 });
    expect(latest?.status).toBe('above');
    // Fewer than 12 weeks before: no range and no word.
    expect(weeks()[11]).toMatchObject({ range: null, status: null });
  });

  test('at most CHART_WEEKS weeks; the oldest shown still has a range from the weeks before it', () => {
    const w = weeklyEffort([], 'peloton', TODAY, '2020-01-01');
    expect(w).toHaveLength(CHART_WEEKS);
    expect(w[0]).toMatchObject({ start: weeksAgo(CHART_WEEKS - 1), effort: 0, range: { low: 0, high: 0 }, status: 'within' });
  });
});

describe('cardioEffort', () => {
  function workout(db: Database, source: SourceId, day: string, effort: number | null, workoutType: WorkoutType = 'cardio') {
    const start = noonOf(day);
    upsertWorkoutSummary(db, {
      source,
      vendorId: `${source}-${++seq}`,
      startedAt: start,
      endedAt: new Date(Date.parse(start) + 1_800_000).toISOString(),
      kind: workoutType === 'cardio' ? 'cycling' : 'strength_training',
      workoutType,
      name: null,
      durationS: 1800,
      calories: null,
      distanceM: null,
      avgHr: null,
      maxHr: null,
      output: null,
      effort,
    });
  }

  test('absent when no connected source has an effort score', () => {
    const db = tempDb();
    workout(db, 'oura', TODAY, null);
    expect(cardioEffort(db, ['oura'], NOW)).toBeNull();
    workout(db, 'peloton', TODAY, 300);
    expect(cardioEffort(db, ['oura'], NOW)).toBeNull();
    expect(cardioEffort(db, [], NOW)).toBeNull();
  });

  test('Peloton connected with effort is the chart; strength workouts are never listed', () => {
    const db = tempDb();
    workout(db, 'oura', TODAY, null);
    workout(db, 'peloton', weeksAgo(1), 200);
    workout(db, 'peloton', TODAY, 300);
    workout(db, 'peloton', TODAY, 400, 'strength');
    const chart = cardioEffort(db, ['oura', 'peloton'], NOW);
    expect(chart).toMatchObject({ source: { id: 'peloton', label: 'Peloton' }, named: false });
    expect(chart?.weeks.map((w) => [w.start, w.effort])).toEqual([
      [weeksAgo(1), 200],
      [TODAY, 300],
    ]);
    expect(chart?.weeks.at(-1)?.workouts.map((w) => [w.source, w.effort])).toEqual([
      ['oura', null],
      ['peloton', 300],
    ]);
  });

  test('ranking effort switches the whole chart to the other source, with no new sync', () => {
    const db = tempDb();
    workout(db, 'oura', weeksAgo(1), 7);
    workout(db, 'oura', TODAY, 8);
    workout(db, 'peloton', weeksAgo(2), 200);
    workout(db, 'peloton', TODAY, 300);
    const sums = () => cardioEffort(db, ['oura', 'peloton'], NOW)?.weeks.map((w) => [w.start, w.effort]);

    expect(cardioEffort(db, ['oura', 'peloton'], NOW)).toMatchObject({ source: { id: 'oura' }, named: true });
    expect(sums()).toEqual([
      [weeksAgo(1), 7],
      [TODAY, 8],
    ]);

    writeSettings(db, { measureSources: { effort: ['peloton', 'oura'] } });
    expect(cardioEffort(db, ['oura', 'peloton'], NOW)).toMatchObject({ source: { id: 'peloton' }, named: true });
    expect(sums()).toEqual([
      [weeksAgo(2), 200],
      [weeksAgo(1), 0],
      [TODAY, 300],
    ]);
  });
});
