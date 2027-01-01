import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import {
  EVENT_TYPES,
  addDays,
  daysBetween,
  daysUsed,
  liveRaw,
  openDb,
  reconcileGone,
  recordEvent,
  replaceDailyScores,
  replaceMuscleReadiness,
  replaceMuscleScores,
  replaceWorkoutSets,
  upsertDailyScores,
  upsertRaw,
  weekStart,
} from './db';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-db-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Midday local time, so hour offsets never cross a date boundary.
const now = new Date(2026, 5, 15, 12, 0, 0);
const daysAgo = (n: number, hours = 0) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12 + hours);

describe('daysUsed', () => {
  test('three opens on the same day are 1 day', () => {
    const db = openDb(tempDir());
    for (const h of [-3, 0, 2]) recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(0, h));
    expect(daysUsed(db, now)).toBe(1);
  });

  test('opens on two different days are 2 days', () => {
    const db = openDb(tempDir());
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(0));
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(1));
    expect(daysUsed(db, now)).toBe(2);
  });

  test('the window is today and the 27 days before it', () => {
    const db = openDb(tempDir());
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(28));
    expect(daysUsed(db, now)).toBe(0);
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(27, -11));
    expect(daysUsed(db, now)).toBe(1);
  });
});

describe('schema', () => {
  test('a Phase 1 app.db gains the new columns and tables and keeps its rows', () => {
    const dir = tempDir();
    const old = new Database(join(dir, 'app.db'), { create: true });
    old.run('CREATE TABLE events (id INTEGER PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL)');
    old.run('CREATE TABLE connections (source TEXT PRIMARY KEY, connected_at TEXT NOT NULL)');
    old.run("INSERT INTO events (type, at) VALUES ('dashboard_opened', '2026-06-15T12:00:00.000Z')");
    old.run("INSERT INTO connections (source, connected_at) VALUES ('withings', '2026-06-01T00:00:00Z')");
    old.close();

    const db = openDb(dir);
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(connections)').all().map((c) => c.name);
    expect(columns).toEqual([
      'source',
      'connected_at',
      'access_token',
      'refresh_token',
      'expires_at',
      'vendor_user_id',
      'scope',
    ]);
    const tables = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((t) => t.name);
    expect(tables).toEqual([
      'body_measures',
      'connections',
      'daily_scores',
      'events',
      'gone_at_source',
      'movements',
      'muscle_readiness',
      'muscle_scores',
      'raw_records',
      'settings',
      'strength_sets',
      'sync_cursors',
      'sync_runs',
      'workout_placements',
      'workout_sets',
      'workout_summaries',
    ]);
    expect(db.query('SELECT source, connected_at FROM connections').all()).toEqual([
      { source: 'withings', connected_at: '2026-06-01T00:00:00Z' },
    ]);
    expect(daysUsed(db, now)).toBe(1);
    db.close();
    // Opening again changes nothing.
    expect(() => openDb(dir).close()).not.toThrow();
  });

  test('a workout_summaries table from before the history fields gains them and keeps its rows', () => {
    const dir = tempDir();
    const old = new Database(join(dir, 'app.db'), { create: true });
    old.run(`CREATE TABLE workout_summaries (
      source TEXT NOT NULL, vendor_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL,
      kind TEXT NOT NULL, workout_type TEXT NOT NULL, name TEXT, duration_s REAL, calories REAL,
      distance_m REAL, avg_hr REAL, max_hr REAL, output REAL, effort REAL, PRIMARY KEY (source, vendor_id))`);
    old.run(`INSERT INTO workout_summaries (source, vendor_id, started_at, ended_at, kind, workout_type, duration_s)
      VALUES ('oura', 'w1', '2026-06-01T10:00:00Z', '2026-06-01T10:30:00Z', 'running', 'cardio', 1800)`);
    old.close();

    const db = openDb(dir);
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(workout_summaries)').all().map((c) => c.name);
    expect(columns.slice(-9)).toEqual([
      'custom',
      'program',
      'exercise_count',
      'volume_kg',
      'hr_series',
      'intensity',
      'muscle_shares',
      'imported',
      'planned_s',
    ]);
    expect(
      db
        .query(
          'SELECT vendor_id, duration_s, custom, program, exercise_count, volume_kg, hr_series, intensity, muscle_shares, imported FROM workout_summaries',
        )
        .all(),
    ).toEqual([
      {
        vendor_id: 'w1',
        duration_s: 1800,
        custom: null,
        program: null,
        exercise_count: null,
        volume_kg: null,
        hr_series: null,
        intensity: null,
        muscle_shares: null,
        imported: null,
      },
    ]);
    db.close();
  });

  test("writing a workout's sets replaces them, so writing twice leaves the same rows", () => {
    const db = openDb(tempDir());
    const sets = [
      { movementId: 'mv-bench', muscles: ['chest' as const, 'triceps' as const] },
      { movementId: null, muscles: [] },
    ];
    replaceWorkoutSets(db, 'tonal', 'a1', [{ movementId: 'old', muscles: ['quads'] }, ...sets]);
    replaceWorkoutSets(db, 'tonal', 'a1', sets);
    replaceWorkoutSets(db, 'tonal', 'a1', sets);
    replaceWorkoutSets(db, 'tonal', 'a2', [{ movementId: 'mv-row', muscles: ['back'] }]);
    expect(db.query('SELECT * FROM workout_sets ORDER BY vendor_id, idx').all()).toEqual([
      { source: 'tonal', vendor_id: 'a1', idx: 0, movement_id: 'mv-bench', muscles: '["chest","triceps"]' },
      { source: 'tonal', vendor_id: 'a1', idx: 1, movement_id: null, muscles: '[]' },
      { source: 'tonal', vendor_id: 'a2', idx: 0, movement_id: 'mv-row', muscles: '["back"]' },
    ]);
  });

  test('storing the same raw record twice keeps one row with the latest payload', () => {
    const db = openDb(tempDir());
    const rec = { source: 'withings', kind: 'measure_group', vendorId: '7', fetchedAt: now };
    upsertRaw(db, { ...rec, payload: { v: 1 } });
    upsertRaw(db, { ...rec, payload: { v: 2 } });
    expect(db.query('SELECT payload FROM raw_records').all()).toEqual([{ payload: '{"v":2}' }]);
  });

  test("the app's database keeps SQLite's default disk sync; only tests turn it off", () => {
    const synchronous = (db: Database) =>
      (db.query('PRAGMA synchronous').get() as { synchronous: number }).synchronous;
    // In this process the test preload (bunfig.toml) is in effect: OFF.
    expect(synchronous(openDb(tempDir()))).toBe(0);
    // A plain `bun` process is what the app runs in: no preload, so FULL.
    const script = `
      import { openDb } from ${JSON.stringify(join(import.meta.dir, 'db.ts'))};
      const db = openDb(${JSON.stringify(tempDir())});
      console.log(db.query('PRAGMA synchronous').get().synchronous);
    `;
    const child = Bun.spawnSync([process.execPath, '-e', script]);
    expect(child.stderr.toString()).toBe('');
    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString().trim()).toBe('2');
  });
});

describe('writers', () => {
  test('the region strength scores change only their own columns', () => {
    const db = openDb(tempDir());
    upsertDailyScores(db, { source: 'tonal', day: '2026-06-14', strength: 480, sleep: 70 });
    upsertDailyScores(db, { source: 'tonal', day: '2026-06-14', strengthUpper: 512, strengthLower: 445, strengthCore: 398 });
    expect(
      db.query('SELECT sleep_score, strength_score, strength_upper, strength_lower, strength_core FROM daily_scores').all(),
    ).toEqual([{ sleep_score: 70, strength_score: 480, strength_upper: 512, strength_lower: 445, strength_core: 398 }]);
  });

  test("a source's muscle scores are replaced whole, so a repeat leaves the same rows", () => {
    const db = openDb(tempDir());
    const chest = { muscle: 'Chest', region: 'upper' as const, score: 520, updatedAt: null };
    replaceMuscleScores(db, 'tonal', [chest, { muscle: 'Quads', region: 'lower', score: 450, updatedAt: null }]);
    replaceMuscleScores(db, 'tonal', [chest, { muscle: 'Quads', region: 'lower', score: 450, updatedAt: null }]);
    expect(db.query('SELECT muscle FROM muscle_scores ORDER BY muscle').all()).toEqual([{ muscle: 'Chest' }, { muscle: 'Quads' }]);
    replaceMuscleScores(db, 'tonal', [chest]);
    expect(db.query('SELECT muscle FROM muscle_scores').all()).toEqual([{ muscle: 'Chest' }]);
  });

  test("a source's muscle readiness is replaced whole, with its read time, and leaves muscle scores alone", () => {
    const db = openDb(tempDir());
    replaceMuscleScores(db, 'tonal', [{ muscle: 'Chest', region: 'upper', score: 520, updatedAt: null }]);
    const rows = [
      { muscle: 'Chest', score: 85 },
      { muscle: 'Quads', score: 42 },
    ];
    replaceMuscleReadiness(db, 'tonal', rows, '2026-06-15T12:00:00.000Z');
    replaceMuscleReadiness(db, 'tonal', rows, '2026-06-15T12:00:00.000Z');
    expect(db.query('SELECT muscle, score, read_at FROM muscle_readiness ORDER BY muscle').all()).toEqual([
      { muscle: 'Chest', score: 85, read_at: '2026-06-15T12:00:00.000Z' },
      { muscle: 'Quads', score: 42, read_at: '2026-06-15T12:00:00.000Z' },
    ]);
    replaceMuscleReadiness(db, 'tonal', [{ muscle: 'Chest', score: 90 }], '2026-06-16T12:00:00.000Z');
    expect(db.query('SELECT muscle, score, read_at FROM muscle_readiness').all()).toEqual([
      { muscle: 'Chest', score: 90, read_at: '2026-06-16T12:00:00.000Z' },
    ]);
    expect(db.query('SELECT score FROM muscle_scores').all()).toEqual([{ score: 520 }]);
  });
});

describe('gone at the source', () => {
  test("liveRaw leaves out a raw record marked 'record' and keeps one marked 'workout'", () => {
    const db = openDb(tempDir());
    for (const id of ['a', 'b', 'c']) upsertRaw(db, { source: 'oura', kind: 'doc', vendorId: id, payload: { id }, fetchedAt: now });
    upsertRaw(db, { source: 'tonal', kind: 'doc', vendorId: 'b', payload: { id: 'b' }, fetchedAt: now });
    reconcileGone(db, { source: 'oura', kind: 'record', stream: 'doc', listed: new Set(['a', 'c']), at: now });
    db.run("INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES ('oura', 'workout', 'c', 'x')");
    expect(liveRaw(db, 'oura', 'doc')).toEqual([{ id: 'a' }, { id: 'c' }]);
    // A mark is per source.
    expect(liveRaw(db, 'tonal', 'doc')).toEqual([{ id: 'b' }]);
  });

  test('a read limited by `within` marks only the unlisted records it covers', () => {
    const db = openDb(tempDir());
    for (const [id, day] of [['old', '2026-01-01'], ['in', '2026-06-10'], ['kept', '2026-06-11']] as const) {
      upsertRaw(db, { source: 'withings', kind: 'doc', vendorId: id, payload: { day }, fetchedAt: now });
    }
    const within = (p: unknown) => (p as { day: string }).day >= '2026-06-01';
    reconcileGone(db, { source: 'withings', kind: 'record', stream: 'doc', listed: new Set(['kept']), at: now, within });
    expect(db.query('SELECT vendor_id FROM gone_at_source').all()).toEqual([{ vendor_id: 'in' }]);
  });

  test("a source's daily scores are replaced whole, leaving other sources' rows alone", () => {
    const db = openDb(tempDir());
    upsertDailyScores(db, { source: 'oura', day: '2026-06-13', sleep: 70, steps: 900 });
    upsertDailyScores(db, { source: 'withings', day: '2026-06-13', sleep: 60 });
    replaceDailyScores(db, 'oura', [{ day: '2026-06-14', readiness: 75 }]);
    expect(db.query('SELECT source, day, sleep_score, readiness_score, steps FROM daily_scores ORDER BY source').all()).toEqual([
      { source: 'oura', day: '2026-06-14', sleep_score: null, readiness_score: 75, steps: null },
      { source: 'withings', day: '2026-06-13', sleep_score: 60, readiness_score: null, steps: null },
    ]);
  });
});

describe('weeks', () => {
  test('a week starts on the Sunday holding the day', () => {
    expect(weekStart('2026-06-14')).toBe('2026-06-14'); // Sunday
    expect(weekStart('2026-06-17')).toBe('2026-06-14');
    expect(weekStart('2026-06-20')).toBe('2026-06-14'); // Saturday
    expect(weekStart('2026-06-21')).toBe('2026-06-21'); // the next Sunday starts a new week
    expect(weekStart('2026-01-01')).toBe('2025-12-28'); // across a year
  });

  test('days step by the calendar, across a DST change in the server zone', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      // Clocks go forward on Sunday 2026-03-08 and back on Sunday 2026-11-01.
      expect(weekStart('2026-03-07')).toBe('2026-03-01');
      expect(weekStart('2026-03-08')).toBe('2026-03-08');
      expect(weekStart('2026-03-14')).toBe('2026-03-08');
      expect(addDays('2026-03-02', 7)).toBe('2026-03-09');
      expect(addDays('2026-03-09', -1)).toBe('2026-03-08'); // 24 hours back would land on the 7th
      expect(addDays('2026-11-02', -7)).toBe('2026-10-26');
      expect(weekStart('2026-10-31')).toBe('2026-10-25');
      expect(weekStart('2026-11-01')).toBe('2026-11-01');
      // A 23-hour and a 25-hour day each count as one.
      expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
      expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2);
      expect(daysBetween('2026-03-09', '2026-03-01')).toBe(-8);
      expect(daysBetween('2026-06-15', '2026-06-15')).toBe(0);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});
