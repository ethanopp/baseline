import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';
import { activity, activityYear, type ActivityWorkout } from './activity';
import { ACTIVITY_LEVELS_MIN, activityLevel } from './activity-levels';

/** A Wednesday in mid-June, server-local. */
const NOW = new Date(2026, 5, 17, 15);
/** Noon, server-local, n days before `now`. */
const noon = (n: number, now = NOW) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12);
const day = (n: number, now = NOW) => localDate(noon(n, now));

function w(source: string, daysAgo: number, minutes: number | null, opts: Partial<ActivityWorkout> & { now?: Date } = {}) {
  const { now = NOW, ...rest } = opts;
  return {
    source,
    startedAt: noon(daysAgo, now).toISOString(),
    durationS: minutes === null ? null : minutes * 60,
    name: null,
    kind: 'workout',
    ...rest,
  } satisfies ActivityWorkout;
}

describe('activityYear', () => {
  test('51 full weeks and this one, from a Sunday to today', () => {
    expect(NOW.getDay()).toBe(3);
    const { days } = activityYear([], NOW);
    expect(days.length).toBe(357 + 4);
    expect(days[0]?.day).toBe(day(3 + 357));
    expect(new Date(`${days[0]?.day}T12:00`).getDay()).toBe(0);
    expect(days.at(-1)?.day).toBe(localDate(NOW));
    expect(new Set(days.map((d) => d.day)).size).toBe(days.length);
    expect(days.every((d) => d.minutes === 0 && d.level === 0 && d.workouts.length === 0)).toBe(true);
  });

  test("a day sums every source, lists each with its label in time order: a title as given, else its activity's label", () => {
    const later = new Date(noon(3).getTime() + 3_600_000).toISOString();
    const { days } = activityYear(
      [w('peloton', 3, 20, { startedAt: later, name: 'Ride' }), w('oura', 3, 25, { kind: 'houseWork' }), w('tonal', 4, 40)],
      NOW,
    );
    const d = days.find((x) => x.day === day(3));
    expect(d?.minutes).toBe(45);
    expect(d?.workouts.map((x) => [x.source.label, x.label, x.minutes])).toEqual([
      ['Oura', 'House Work', 25],
      ['Peloton', 'Ride', 20],
    ]);
  });

  test('a workout with no duration is listed and counted but adds no minutes', () => {
    const { days, counts } = activityYear([w('oura', 0, null)], NOW);
    expect(days.at(-1)?.minutes).toBe(0);
    expect(days.at(-1)?.workouts.length).toBe(1);
    expect(counts.week).toBe(1);
  });

  test('levels step at the thresholds', () => {
    const [one, two, three, four] = ACTIVITY_LEVELS_MIN;
    expect([0, one - 0.5, one, two - 1, two, three, four, four * 2].map(activityLevel)).toEqual([0, 0, 1, 1, 2, 3, 4, 4]);
    const { days } = activityYear([w('oura', 1, two), w('oura', 2, two - 1)], NOW);
    expect(days.find((d) => d.day === day(1))?.level).toBe(2);
    expect(days.find((d) => d.day === day(2))?.level).toBe(1);
  });

  test('counts this week from Sunday, this month and this year to today; the future is ignored', () => {
    const { days, counts } = activityYear(
      [
        w('oura', 0, 30), // today
        w('oura', 3, 30), // Sunday, this week
        w('oura', 4, 30), // the Saturday before, last week
        w('tonal', 10, 30), // earlier this month
        w('tonal', 60, 30), // earlier this year
        w('peloton', 180, 30), // last December, on the grid
        w('peloton', -1, 30), // tomorrow
      ],
      NOW,
    );
    expect(counts).toEqual({
      week: 2,
      month: 4,
      year: 5,
      // Split per source in source order; Peloton's only workouts this year are last December's and tomorrow's.
      bySource: [
        { source: { id: 'oura', label: 'Oura' }, week: 2, month: 3, year: 3 },
        { source: { id: 'tonal', label: 'Tonal' }, week: 0, month: 1, year: 2 },
      ],
    });
    // One source this year: no split.
    expect(activityYear([w('oura', 0, 30), w('peloton', 180, 30)], NOW).counts.bySource).toEqual([]);
    expect(days.find((d) => d.day === day(180))?.minutes).toBe(30);
    expect(days.reduce((n, d) => n + d.workouts.length, 0)).toBe(6);
  });

  test('in late December the year counts from 1 January, before the grid starts', () => {
    const now = new Date(2026, 11, 29, 15);
    const jan1 = new Date(2026, 0, 1, 12).toISOString();
    const { days, counts } = activityYear([w('oura', 0, 30, { now, startedAt: jan1 })], now);
    expect((days[0]?.day ?? '') > '2026-01-01').toBe(true);
    expect(counts.year).toBe(1);
  });
});

describe('activity', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  function tempDb(): Database {
    const dir = mkdtempSync(join(tmpdir(), 'baseline-activity-'));
    dirs.push(dir);
    return openDb(dir);
  }
  function store(db: Database, source: SourceId, daysAgo: number, kind = 'workout', hoursLater = 0) {
    const start = new Date(noon(daysAgo).getTime() + hoursLater * 3_600_000);
    upsertWorkoutSummary(db, {
      source,
      vendorId: `${source}-${daysAgo}-${kind}`,
      startedAt: start.toISOString(),
      endedAt: new Date(start.getTime() + 1_800_000).toISOString(),
      kind,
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
    });
  }

  test('absent with no connected source that records workouts', () => {
    const db = tempDb();
    expect(activity(db, ['oura'], NOW)).toBeNull();
    store(db, 'oura', 1);
    expect(activity(db, [], NOW)).toBeNull();
    expect(activity(db, ['withings'], NOW)).toBeNull();
    expect(activity(db, ['oura'], NOW)?.counts.week).toBe(1);
  });

  test('an unticked kind leaves the day and every count, and comes back when ticked again', () => {
    const db = tempDb();
    store(db, 'oura', 1);
    store(db, 'oura', 1, 'Walking', 2);
    store(db, 'tonal', 2, 'walking');
    const figures = () => {
      const a = activity(db, ['oura', 'tonal'], NOW);
      return { day: a?.days.find((x) => x.day === day(1))?.minutes, counts: a?.counts };
    };
    const before = {
      day: 60,
      counts: {
        week: 3,
        month: 3,
        year: 3,
        bySource: [
          { source: { id: 'oura', label: 'Oura' }, week: 2, month: 2, year: 2 },
          { source: { id: 'tonal', label: 'Tonal' }, week: 1, month: 1, year: 1 },
        ],
      },
    };
    expect(figures()).toEqual(before);
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(figures()).toEqual({ day: 30, counts: { week: 1, month: 1, year: 1, bySource: [] } });
    writeSettings(db, { excludedKinds: [] });
    expect(figures()).toEqual(before);
  });

  test('reads only connected sources', () => {
    const db = tempDb();
    store(db, 'oura', 1);
    store(db, 'tonal', 1);
    const d = activity(db, ['oura'], NOW)?.days.find((x) => x.day === day(1));
    expect(d?.workouts.map((x) => x.source.id)).toEqual(['oura']);
    expect(d?.minutes).toBe(30);
  });
});
