import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate, openDb } from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { bodyPage } from './body';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-body-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Server-local `hour` o'clock, n days before NOW. */
const at = (n: number, hour = 12) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, hour);
const day = (n: number) => localDate(at(n));

/** A change against the last reading before the range, or against the first reading. */
const start = (change: number | null) => ({ change, against: 'start' as const });
const first = (change: number | null) => ({ change, against: 'first' as const });

/** One body_measures row of a Withings type, value × 10^unit as received. */
function measure(db: Database, source: string, type: number, when: Date, value: number, unit = -1) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, ?, ?, ?, ?)').run(
    source,
    `${source}-${type}-${when.toISOString()}`,
    type,
    when.toISOString(),
    value,
    unit,
  );
}

/** A body-composition scale's history: weight, fat, muscle and bone. */
function composition(db: Database) {
  measure(db, 'withings', 1, at(0), 80_000, -3);
  measure(db, 'withings', 6, at(40), 210);
  measure(db, 'withings', 6, at(0), 205);
  measure(db, 'withings', 76, at(40), 350);
  measure(db, 'withings', 76, at(0), 352);
  measure(db, 'withings', 88, at(0), 31);
}

describe('body page', () => {
  test('weight, then fat, muscle and bone, each chart one reading per day, oldest first, with their change per range', () => {
    const db = tempDb();
    composition(db);
    const page = bodyPage(db, ['withings'], NOW);
    expect(page.ranges.map((r) => [r.id, r.since])).toEqual([
      ['30d', day(29)],
      ['90d', day(89)],
      ['1y', day(364)],
      ['all', null],
    ]);
    expect(page.measures).toEqual([
      {
        id: 'weight',
        label: 'Weight',
        unit: 'kg',
        source: null,
        points: [{ day: day(0), value: 80 }],
        change: { '30d': first(null), '90d': first(null), '1y': first(null), all: first(null) },
        changeUnit: 'percent',
        tone: 'neutral',
      },
      {
        id: 'bodyFat',
        label: 'Body fat',
        unit: 'percent',
        source: null,
        points: [
          { day: day(40), value: 21 },
          { day: day(0), value: 20.5 },
        ],
        // 20.5 against 21 in every range, in percentage points; a decrease is good.
        change: { '30d': start(-0.5), '90d': first(-0.5), '1y': first(-0.5), all: first(-0.5) },
        changeUnit: 'points',
        tone: 'inverted',
      },
      {
        id: 'muscleMass',
        label: 'Muscle mass',
        unit: 'kg',
        source: null,
        points: [
          { day: day(40), value: 35 },
          { day: day(0), value: 35.2 },
        ],
        change: { '30d': start(1), '90d': first(1), '1y': first(1), all: first(1) },
        changeUnit: 'percent',
        tone: 'normal',
      },
      {
        id: 'boneMass',
        label: 'Bone mass',
        unit: 'kg',
        source: null,
        points: [{ day: day(0), value: 3.1 }],
        change: { '30d': first(null), '90d': first(null), '1y': first(null), all: first(null) },
        changeUnit: 'percent',
        tone: 'normal',
      },
    ]);
  });

  test('a scale that reports only weight charts weight alone: kg, neutral, oldest first, its change per range', () => {
    const db = tempDb();
    measure(db, 'withings', 1, at(400), 84_000, -3);
    measure(db, 'withings', 1, at(40), 82_000, -3);
    measure(db, 'withings', 1, at(0), 80_000, -3);
    expect(bodyPage(db, ['withings'], NOW).measures).toEqual([
      {
        id: 'weight',
        label: 'Weight',
        unit: 'kg',
        source: null,
        points: [
          { day: day(400), value: 84 },
          { day: day(40), value: 82 },
          { day: day(0), value: 80 },
        ],
        // 80 against the last reading before the range: 82 for 30 days, 84 for 90 days and a year;
        // against the first, 84, for all time.
        change: { '30d': start(-2), '90d': start(-5), '1y': start(-5), all: first(-5) },
        changeUnit: 'percent',
        tone: 'neutral',
      },
    ]);
  });

  test('with Withings not connected, nothing is charted', () => {
    const disconnected = tempDb();
    composition(disconnected);
    expect(bodyPage(disconnected, ['oura', 'tonal', 'peloton'], NOW).measures).toEqual([]);
  });

  test('two readings on one day chart the newest', () => {
    const db = tempDb();
    measure(db, 'withings', 76, at(0, 7), 350);
    measure(db, 'withings', 76, at(0, 20), 352);
    expect(bodyPage(db, ['withings'], NOW).measures[0]?.points).toEqual([{ day: day(0), value: 35.2 }]);
  });

  test('the ranking picks each day\'s source, and the source is named when two report it', () => {
    const db = tempDb();
    measure(db, 'withings', 76, at(1), 350);
    measure(db, 'oura', 76, at(1), 360);
    measure(db, 'oura', 76, at(0), 362);
    const muscle = () => bodyPage(db, ['withings', 'oura'], NOW).measures[0];
    expect(muscle()?.points).toEqual([
      { day: day(1), value: 35 },
      { day: day(0), value: 36.2 },
    ]);
    expect(muscle()?.source).toEqual({ id: 'oura', label: 'Oura' });
    writeSettings(db, { measureSources: { muscleMass: ['oura'] } });
    expect(muscle()?.points.map((p) => p.value)).toEqual([36, 36.2]);
    // A source that is not connected never supplies a reading.
    expect(bodyPage(db, ['withings'], NOW).measures[0]?.points).toEqual([{ day: day(1), value: 35 }]);
  });
});

const IDS: SourceId[] = SOURCES.map((s) => s.id);
/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe('every combination of sources, none included', () => {
  test.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('%s: charts only with Withings connected', (_, connected) => {
    const db = tempDb();
    composition(db);
    const page = bodyPage(db, connected, NOW);
    expect(page.measures.map((m) => m.id)).toEqual(
      connected.includes('withings') ? ['weight', 'bodyFat', 'muscleMass', 'boneMass'] : [],
    );
  });
});
