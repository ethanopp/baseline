import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, weekStart } from '../db';
import { nameKey } from '../muscles';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { SESSION_ORDER } from './measures';
import type { Reading } from './overview';
import { BUSY_DURATIONS, BUSY_WEEK, EMPTY_WEEK, NOW, at, seedAllSources, workout } from './weekly.fixture';
import { WEEKLY_WEEKS, type Weekly, type WeeklyInput, type WeeklyWorkout, weekly, weeklyTable } from './weekly';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-weekly-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const TODAY = '2026-06-17';

const row = (source: SourceId, day: string, hour: number, minutes: number, durationS: number | null = minutes * 60, minute = 0): WeeklyWorkout => {
  const startedAt = at(day, hour, minute);
  return { source, startedAt, endedAt: new Date(Date.parse(startedAt) + minutes * 60_000).toISOString(), durationS };
};
const reading = (source: SourceId, day: string, value: number): Reading => ({ source, day, at: at(day, 7), value });

const table = (extra: Partial<WeeklyInput>) =>
  weeklyTable({ today: TODAY, workouts: null, sessionOrder: SESSION_ORDER, measures: {}, ...extra });
const week = (w: Weekly | null, start: string) => w?.weeks.find((x) => x.start === start)?.values;

describe('weeks', () => {
  test('the last 12 Sunday weeks, newest first, the current one to today', () => {
    const w = table({ workouts: [] });
    expect(w.weeks).toHaveLength(WEEKLY_WEEKS);
    expect(w.weeks[0]).toMatchObject({ start: '2026-06-14', end: TODAY });
    expect(w.weeks[1]).toMatchObject({ start: '2026-06-07', end: '2026-06-13' });
    expect(w.weeks.at(-1)?.start).toBe('2026-03-29');
    for (const x of w.weeks) expect(weekStart(x.start)).toBe(x.start);
    expect(w.weeks.map((x) => x.start)).toEqual([...w.weeks.map((x) => x.start)].sort().reverse());
  });
});

describe('training', () => {
  test('a session two sources recorded counts once, with the kept record’s duration', () => {
    const w = table({ workouts: [row('tonal', '2026-06-09', 9, 45), row('oura', '2026-06-09', 9, 30, 1800, 10)] });
    expect(week(w, BUSY_WEEK)).toMatchObject({ workouts: 1, trainingS: 2700 });
  });

  test('back to back sessions count twice and their minutes add up', () => {
    const w = table({ workouts: [row('tonal', '2026-06-09', 9, 45), row('oura', '2026-06-09', 9, 30, 1800, 45)] });
    expect(week(w, BUSY_WEEK)).toMatchObject({ workouts: 2, trainingS: 4500 });
  });

  test('a week with no workouts is a dash in both columns; a workout without a duration counts but adds no minutes', () => {
    const w = table({ workouts: [row('peloton', '2026-06-15', 8, 20, null)] });
    expect(week(w, '2026-06-14')).toEqual({ workouts: 1, trainingS: null });
    expect(week(w, BUSY_WEEK)).toEqual({ workouts: null, trainingS: null });
  });

  test('workouts before the first week or after today are left out', () => {
    const w = table({ workouts: [row('tonal', '2026-03-28', 9, 30), row('tonal', '2026-06-18', 9, 30)] });
    expect(w.weeks.every((x) => x.values.workouts === null)).toBe(true);
  });

  test('no workout source: no training columns', () => {
    expect(table({}).columns).toEqual([]);
  });
});

describe('sleep and readiness', () => {
  const sleep = [reading('oura', '2026-06-08', 80), reading('oura', '2026-06-10', 85), reading('withings', '2026-06-09', 60), reading('withings', '2026-05-26', 64)];

  test('the week’s mean from the best-ranked source with data that week, rounded', () => {
    const w = table({ measures: { sleepScore: { sources: ['oura', 'withings'], readings: sleep } } });
    expect(w.columns.map((c) => c.id)).toEqual(['sleepScore']);
    expect(week(w, BUSY_WEEK)).toEqual({ sleepScore: 83 });
    // Only Withings has data that week.
    expect(week(w, '2026-05-24')).toEqual({ sleepScore: 64 });
    expect(week(w, EMPTY_WEEK)).toEqual({ sleepScore: null });
  });

  test('ranking Withings first uses only its values', () => {
    const w = table({ measures: { sleepScore: { sources: ['withings', 'oura'], readings: sleep } } });
    expect(week(w, BUSY_WEEK)).toEqual({ sleepScore: 60 });
  });

  test('a source not in the list is never used', () => {
    const w = table({ measures: { readiness: { sources: ['oura'], readings: [reading('withings', '2026-06-09', 50)] } } });
    expect(week(w, BUSY_WEEK)).toEqual({ readiness: null });
  });
});

describe('weight change', () => {
  test('the week’s last reading less the one before it, however long ago', () => {
    const readings = [reading('withings', '2026-01-10', 79), reading('withings', '2026-05-20', 80), reading('withings', '2026-06-10', 80.4), reading('withings', '2026-06-11', 80.1)];
    const w = table({ measures: { weight: { sources: ['withings'], readings } } });
    expect(week(w, '2026-05-17')?.weightChange).toBeCloseTo(1);
    expect(week(w, BUSY_WEEK)?.weightChange).toBeCloseTo(0.1);
    expect(week(w, EMPTY_WEEK)?.weightChange).toBeNull();
  });

  test('the first reading with nothing before it is a dash', () => {
    const w = table({ measures: { weight: { sources: ['withings'], readings: [reading('withings', '2026-05-20', 80)] } } });
    expect(week(w, '2026-05-17')).toEqual({ weightChange: null });
  });
});

describe('from stored data', () => {
  test('an unticked workout type is left out of the count and the minutes', () => {
    const db = tempDb();
    seedAllSources(db);
    workout(db, 'oura', '2026-06-11', 10, 600, { kind: 'Yoga' });
    const all: SourceId[] = ['oura', 'tonal', 'peloton', 'withings'];
    expect(week(weekly(db, all, NOW), BUSY_WEEK)).toMatchObject({ workouts: 4, trainingS: 6300 });
    writeSettings(db, { excludedKinds: [nameKey('yoga')] });
    expect(week(weekly(db, all, NOW), BUSY_WEEK)).toMatchObject({ workouts: 3, trainingS: 5700 });
  });
});

const IDS: SourceId[] = SOURCES.map((s) => s.id);
/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

test('there is one combination per subset of the sources, including none', () => {
  expect(COMBOS).toHaveLength(2 ** IDS.length);
});

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('columns for what the connected sources provide, training from them only, dashes in the empty week', () => {
    const db = tempDb();
    seedAllSources(db);
    const w = weekly(db, connected, NOW);
    if (connected.length === 0) {
      expect(w).toBeNull();
      return;
    }
    const has = (id: SourceId) => connected.includes(id);
    const training = (Object.keys(BUSY_DURATIONS) as (keyof typeof BUSY_DURATIONS)[]).filter(has);
    const expected = [
      ...(training.length ? ['workouts', 'trainingS'] : []),
      ...(has('oura') || has('withings') ? ['sleepScore'] : []),
      ...(has('oura') ? ['readiness'] : []),
      ...(has('withings') ? ['weightChange'] : []),
    ];
    expect(w?.columns.map((c) => c.id)).toEqual(expected as never);

    const busy = week(w, BUSY_WEEK) ?? {};
    if (training.length) {
      expect(busy.workouts).toBe(training.length);
      expect(busy.trainingS).toBe(training.reduce((s, id) => s + BUSY_DURATIONS[id], 0));
    }
    if (expected.includes('sleepScore')) expect(busy.sleepScore).toBe(has('oura') ? 82 : 60);
    if (has('oura')) expect(busy.readiness).toBe(73);
    if (has('withings')) expect(busy.weightChange).toBeCloseTo(0.4);

    expect(week(w, EMPTY_WEEK)).toEqual(Object.fromEntries(expected.map((id) => [id, null])));
  });
});
