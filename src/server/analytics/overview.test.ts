import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';
import { changeBetween, changeOver, type KpiSection, kpiTiles, percentChange } from './overview';
import { RANGES, type RangeId } from './ranges';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-overview-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Noon, server-local, n days before NOW. */
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
const day = (n: number) => localDate(noon(n));

function weigh(db: Database, source: string, daysAgo: number, grams: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, 1, ?, ?, -3)').run(
    source,
    `${source}-${daysAgo}`,
    noon(daysAgo).toISOString(),
    grams,
  );
}

/** One body_measures row of a Withings type, value × 10^unit as received. */
function measure(db: Database, type: number, daysAgo: number, value: number, unit = -1) {
  db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', ?, ?, ?, ?, ?)").run(
    `${type}-${daysAgo}`,
    type,
    noon(daysAgo).toISOString(),
    value,
    unit,
  );
}

function workout(
  db: Database,
  source: string,
  daysAgo: number,
  durationS: number | null = 1800,
  extra: Partial<WorkoutSummary> = {},
) {
  const start = noon(daysAgo);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}${extra.kind ?? ''}`,
    startedAt: start.toISOString(),
    // A record without a duration figure still ran for its start-to-end span.
    endedAt: new Date(start.getTime() + (durationS ?? 1800) * 1000).toISOString(),
    kind: 'walking',
    workoutType: 'cardio',
    name: null,
    durationS,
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

/** One range's sections. */
const figures = (db: Database, connected: SourceId[], range: RangeId = '30d') => kpiTiles(db, connected, NOW).sections[range];
const all = (sections: KpiSection[]) => sections.flatMap((s) => s.tiles);
const tile = (sections: KpiSection[], id: string) => all(sections).find((t) => t.id === id);

describe('windows', () => {
  test.each(RANGES.flatMap((r) => (r.days === null ? [] : [[r.id, r.days] as const])))(
    '%s: a total covers its first day to today and compares with the same length before, to the day',
    (range, days) => {
      const db = tempDb();
      // Today, tomorrow (in neither), and the two ends of the range, of the period before it and of what is older.
      for (const n of [-1, 0, days - 1, days, days + 1, 2 * days - 1, 2 * days]) workout(db, 'oura', n);
      // 2 against the 3 before.
      expect(tile(figures(db, ['oura'], range), 'workouts')).toMatchObject({ value: 2, change: -33, against: 'previous' });
      expect(tile(figures(db, ['oura'], range), 'trainingTime')).toMatchObject({ value: 3600, change: -33 });
    },
  );

  test('all time adds up everything to today and compares with nothing', () => {
    const db = tempDb();
    for (const n of [-1, 0, 29, 400, 900]) workout(db, 'oura', n);
    expect(tile(figures(db, ['oura'], 'all'), 'workouts')).toMatchObject({ value: 4, change: null, against: 'previous' });
  });

  test('every range has the same sections and tiles, whatever it holds', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(200), sleep: 80 });
    workout(db, 'tonal', 200);
    const { ranges, sections } = kpiTiles(db, ['oura', 'tonal'], NOW);
    expect(ranges.map((r) => r.id)).toEqual(RANGES.map((r) => r.id));
    for (const { id } of RANGES) expect(all(sections[id]).map((t) => t.id)).toEqual(['sleepScore', 'workouts', 'trainingTime']);
  });
});

describe('sections', () => {
  const shape = (sections: KpiSection[]) => sections.map((s) => [s.id, s.tiles.map((t) => t.id)]);

  test('latest holds the readings and totals the workouts, in that order', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80, readiness: 70, activity: 75 });
    weigh(db, 'withings', 1, 80_000);
    db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', 'fat', 6, ?, 205, -1)").run(
      noon(1).toISOString(),
    );
    workout(db, 'oura', 1);
    expect(shape(figures(db, ['oura', 'withings']))).toEqual([
      ['latest', ['sleepScore', 'readiness', 'activityScore', 'weight', 'bodyFat']],
      ['totals', ['workouts', 'trainingTime']],
    ]);
  });

  test('a section with no tiles is left out', () => {
    const scores = tempDb();
    upsertDailyScores(scores, { source: 'oura', day: day(1), sleep: 80 });
    expect(shape(figures(scores, ['oura']))).toEqual([['latest', ['sleepScore']]]);
    const workouts = tempDb();
    workout(workouts, 'tonal', 1);
    expect(shape(figures(workouts, ['tonal']))).toEqual([['totals', ['workouts', 'trainingTime']]]);
    expect(figures(tempDb(), ['oura', 'tonal'])).toEqual([]);
  });
});

describe('body composition', () => {
  const COMPOSITION = ['bodyFat', 'muscleMass', 'boneMass'];

  test('fat, muscle and bone each get a tile after weight, against the last reading before the range', () => {
    const db = tempDb();
    weigh(db, 'withings', 0, 80_000);
    measure(db, 6, 0, 205);
    measure(db, 76, 40, 350);
    measure(db, 76, 0, 352);
    measure(db, 88, 0, 31);
    const tiles = figures(db, ['withings']);
    expect(tiles[0]?.tiles.map((t) => t.id)).toEqual(['weight', ...COMPOSITION]);
    expect(tile(tiles, 'bodyFat')).toMatchObject({ label: 'Body fat', unit: 'percent', value: 20.5, change: null });
    expect(tile(tiles, 'muscleMass')).toMatchObject({ label: 'Muscle mass', unit: 'kg', value: 35.2, change: 1, changeUnit: 'percent', tone: 'normal' });
    expect(tile(tiles, 'boneMass')).toMatchObject({ label: 'Bone mass', unit: 'kg', value: 3.1, change: null, changeUnit: 'percent', tone: 'normal' });
  });

  test('body fat changes in percentage points, and a decrease is good', () => {
    const db = tempDb();
    measure(db, 6, 35, 210);
    measure(db, 6, 5, 205);
    expect(tile(figures(db, ['withings']), 'bodyFat')).toMatchObject({
      value: 20.5,
      change: -0.5,
      changeUnit: 'points',
      tone: 'inverted',
    });
  });

  test('a scale that reports only weight, or Withings not connected, gives no composition tiles', () => {
    const weightOnly = tempDb();
    weigh(weightOnly, 'withings', 0, 80_000);
    expect(all(figures(weightOnly, ['withings'])).map((t) => t.id)).toEqual(['weight']);
    const disconnected = tempDb();
    weigh(disconnected, 'withings', 0, 80_000);
    measure(disconnected, 6, 0, 205);
    measure(disconnected, 76, 0, 352);
    measure(disconnected, 88, 0, 31);
    expect(figures(disconnected, ['oura', 'tonal', 'peloton'])).toEqual([]);
  });
});

describe('scores', () => {
  const changes = (db: Database, connected: SourceId[], id: string) =>
    RANGES.map((r) => {
      const t = tile(figures(db, connected, r.id), id);
      return [r.id, t?.value, t?.change];
    });

  test('a score shows its newest day in every range, and its change since the last reading before the range', () => {
    const db = tempDb();
    for (const [n, readiness] of [[500, 50], [200, 60], [40, 75], [20, 90], [0, 72]] as const) {
      upsertDailyScores(db, { source: 'oura', day: day(n), readiness });
    }
    expect(changes(db, ['oura'], 'readiness')).toEqual([
      ['30d', 72, -4],
      ['90d', 72, 20],
      ['1y', 72, 44],
      ['all', 72, 44],
    ]);
    expect(tile(figures(db, ['oura']), 'readiness')?.against).toBe('start');
  });

  test('body fat changes in points; a day weighed twice counts once, by its newest reading, as on the Body page', () => {
    const db = tempDb();
    measure(db, 6, 100, 230);
    measure(db, 6, 50, 220);
    measure(db, 6, 0, 205);
    weigh(db, 'withings', 0, 80_000);
    db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', 'again', 1, ?, 79000, -3)").run(
      new Date(noon(0).getTime() + 3_600_000).toISOString(),
    );
    expect(changes(db, ['withings'], 'bodyFat')).toEqual([
      ['30d', 20.5, -1.5],
      ['90d', 20.5, -2.5],
      ['1y', 20.5, -2.5],
      ['all', 20.5, -2.5],
    ]);
    // One day weighed: nothing to compare.
    expect(changes(db, ['withings'], 'weight').map((c) => c.slice(1))).toEqual(Array(4).fill([79, null]));
  });
});

describe('winner and tag', () => {
  function sleepBoth(db: Database) {
    upsertDailyScores(db, { source: 'oura', day: day(1), sleep: 80 });
    upsertDailyScores(db, { source: 'oura', day: day(2), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
  }

  test('ranking Withings first makes it the value and the tag', () => {
    const db = tempDb();
    sleepBoth(db);
    writeSettings(db, { measureSources: { sleepScore: ['withings'] } });
    expect(tile(figures(db, ['withings', 'oura']), 'sleepScore')).toMatchObject({
      value: 70,
      source: { id: 'withings', label: 'Withings' },
    });
  });

  test('a top-ranked source that stopped never takes over a longer range: value and change come from the current one', () => {
    const db = tempDb();
    for (const n of [60, 70, 300]) upsertDailyScores(db, { source: 'oura', day: day(n), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(80), sleep: 50 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
    for (const { id } of RANGES) {
      expect(tile(figures(db, ['withings', 'oura'], id), 'sleepScore')).toMatchObject({ value: 70, change: 40, source: { id: 'withings' } });
    }
  });

  test('with no source current, the one that reported last supplies every range', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(80), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(60), sleep: 70 });
    expect(tile(figures(db, ['withings', 'oura'], '30d'), 'sleepScore')).toMatchObject({ value: null, change: null, source: null });
    for (const id of ['90d', '1y', 'all'] as const) {
      expect(tile(figures(db, ['withings', 'oura'], id), 'sleepScore')).toMatchObject({ value: 70, source: { id: 'withings' } });
    }
  });

  test('a top-ranked source with nothing in the window falls through to the next', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(40), sleep: 90 });
    upsertDailyScores(db, { source: 'withings', day: day(1), sleep: 70 });
    expect(tile(figures(db, ['withings', 'oura']), 'sleepScore')).toMatchObject({
      value: 70,
      source: { id: 'withings' },
    });
  });
});

describe('a dash, not zero', () => {
  test('a connected source with only old data gives no value and no change until the range reaches it', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: day(100), readiness: 70 });
    workout(db, 'oura', 100);
    for (const range of ['30d', '90d'] as const) {
      for (const id of ['readiness', 'workouts', 'trainingTime']) {
        expect(tile(figures(db, ['oura'], range), id)).toMatchObject({ value: null, change: null, source: null });
      }
    }
    for (const range of ['1y', 'all'] as const) {
      expect(['readiness', 'workouts'].map((id) => tile(figures(db, ['oura'], range), id)?.value)).toEqual([70, 1]);
    }
  });
});

describe('change', () => {
  test('a whole percent from the same source\'s last reading before the range; weight alone is neutral', () => {
    const db = tempDb();
    weigh(db, 'withings', 35, 80_000);
    weigh(db, 'withings', 20, 78_000);
    weigh(db, 'withings', 5, 76_000);
    upsertDailyScores(db, { source: 'oura', day: day(5), sleep: 66 });
    upsertDailyScores(db, { source: 'oura', day: day(35), sleep: 60 });
    const tiles = figures(db, ['withings', 'oura']);
    // 76 against 80, the last reading before the range.
    expect(tile(tiles, 'weight')).toMatchObject({ value: 76, change: -5, tone: 'neutral', against: 'start' });
    expect(tile(tiles, 'sleepScore')).toMatchObject({ value: 66, change: 10, tone: 'normal', against: 'start' });
  });

  test('a first reading gives no change', () => {
    const db = tempDb();
    weigh(db, 'withings', 5, 76_000);
    expect(tile(figures(db, ['withings']), 'weight')).toMatchObject({ value: 76, change: null });
  });
});

describe('workouts', () => {
  test('a session two connected sources recorded counts once; disconnected sources count nothing', () => {
    const db = tempDb();
    workout(db, 'oura', 3, 1800);
    workout(db, 'tonal', 3, 1800);
    workout(db, 'oura', 4, 1200);
    workout(db, 'tonal', 40, 3600);
    workout(db, 'peloton', 5, 1800);
    const tiles = figures(db, ['oura', 'tonal']);
    expect(tile(tiles, 'workouts')).toMatchObject({ value: 2, change: 100, source: null });
    expect(tile(tiles, 'trainingTime')).toMatchObject({ value: 3000, change: -17, source: null });
  });

  test('an unticked kind leaves the count, training time and volume; a vendor score stays; ticking brings it back', () => {
    const db = tempDb();
    workout(db, 'oura', 3, 1800, { kind: 'running' });
    workout(db, 'oura', 4, 1200); // walking
    workout(db, 'tonal', 3, 3000, { kind: 'Upper Push', workoutType: 'strength', volumeKg: 5000 });
    workout(db, 'tonal', 5, 2400, { kind: 'Legs', workoutType: 'strength', volumeKg: 3000 });
    upsertDailyScores(db, { source: 'oura', day: day(1), readiness: 80 });
    const values = () => {
      const tiles = figures(db, ['oura', 'tonal']);
      return ['workouts', 'trainingTime', 'volume', 'readiness'].map((id) => tile(tiles, id)?.value);
    };
    expect(values()).toEqual([4, 8400, 8000, 80]);
    writeSettings(db, { excludedKinds: ['walking', 'legs'] });
    expect(values()).toEqual([2, 4800, 5000, 80]);
    writeSettings(db, { excludedKinds: [] });
    expect(values()).toEqual([4, 8400, 8000, 80]);
  });

  test('workout tiles split their value by source once two sources have workouts in the window; one source has no split', () => {
    const db = tempDb();
    workout(db, 'tonal', 3, 3600);
    workout(db, 'peloton', 4, 1800);
    workout(db, 'peloton', 5, 1800);
    // Before the window: no part for Oura.
    workout(db, 'oura', 40, 1800);
    const tiles = figures(db, ['oura', 'tonal', 'peloton']);
    const tonal = { id: 'tonal', label: 'Tonal' } as const;
    const peloton = { id: 'peloton', label: 'Peloton' } as const;
    expect(tile(tiles, 'workouts')).toMatchObject({
      value: 3,
      parts: [
        { source: tonal, value: 1 },
        { source: peloton, value: 2 },
      ],
    });
    // Oura's workout 40 days ago has its part once the range holds it.
    expect(tile(figures(db, ['oura', 'tonal', 'peloton'], '90d'), 'workouts')?.parts.map((p) => [p.source.id, p.value])).toEqual([
      ['oura', 1],
      ['tonal', 1],
      ['peloton', 2],
    ]);
    expect(tile(tiles, 'trainingTime')?.parts).toEqual([
      { source: tonal, value: 3600 },
      { source: peloton, value: 3600 },
    ]);
    expect(tile(figures(db, ['oura', 'tonal']), 'workouts')?.parts).toEqual([]);
    upsertDailyScores(db, { source: 'oura', day: day(1), readiness: 80 });
    expect(tile(figures(db, ['oura', 'tonal', 'peloton']), 'readiness')?.parts).toEqual([]);
  });

  test('records without a duration count as workouts but give no training time', () => {
    const db = tempDb();
    workout(db, 'oura', 3, null);
    const tiles = figures(db, ['oura']);
    expect(tile(tiles, 'workouts')?.value).toBe(1);
    expect(tile(tiles, 'trainingTime')).toBeUndefined();
  });
});

test('percentChange is whole percent, and null with nothing to compare or a zero baseline', () => {
  expect(percentChange(110, 100)).toBe(10);
  expect(percentChange(487.4, 470)).toBe(4);
  expect(percentChange(90, 100)).toBe(-10);
  expect(percentChange(null, 100)).toBeNull();
  expect(percentChange(100, null)).toBeNull();
  expect(percentChange(100, 0)).toBeNull();
});

test('changeBetween in percentage points is one decimal, never -0, and null with a side missing', () => {
  expect(changeBetween(20.5, 21, 'points')).toBe(-0.5);
  expect(changeBetween(20.02, 20.04, 'points')).toBe(0);
  expect(changeBetween(1, 0, 'points')).toBe(1);
  expect(changeBetween(null, 21, 'points')).toBeNull();
  expect(changeBetween(20.5, null, 'points')).toBeNull();
});

describe('changeOver', () => {
  const r = (day: string, value: number) => ({ day, value });
  test('compares the latest reading with the last one before the range', () => {
    expect(changeOver([r('2026-01-01', 400), r('2026-05-01', 440), r('2026-06-10', 484)], '2026-05-17')).toBe(10);
  });
  test('with no reading before the range, compares with the first one in it', () => {
    expect(changeOver([r('2026-05-20', 400), r('2026-06-10', 500)], '2026-05-17')).toBe(25);
  });
  test('all time compares with the first reading', () => {
    expect(changeOver([r('2025-01-01', 400), r('2026-05-20', 420), r('2026-06-10', 500)], null)).toBe(25);
  });
  test('a single reading, or no reading in the range since the baseline, has nothing to compare', () => {
    expect(changeOver([r('2026-06-10', 500)], '2026-05-17')).toBeNull();
    expect(changeOver([r('2026-06-10', 500)], null)).toBeNull();
    expect(changeOver([], null)).toBeNull();
  });
});
