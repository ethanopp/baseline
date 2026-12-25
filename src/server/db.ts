import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WorkoutType } from './workout-types';

/** The one list of event names the server writes and `bun run stats` reads. */
export const EVENT_TYPES = { dashboardOpened: 'dashboard_opened' } as const;
export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

/** Events that count as a day of use for the bet (PRD "The bet"). */
const USE_EVENTS: readonly EventType[] = [EVENT_TYPES.dashboardOpened];

/** Where the SQLite file lives: `DATA_DIR`, default `data`, relative to the working directory. */
export function dataDir(): string {
  return resolve(process.env.DATA_DIR ?? 'data');
}

export function openDb(dir: string): Database {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'app.db'), { create: true, strict: true });
  // WAL lets `bun run stats` read while the app is running.
  db.run('PRAGMA journal_mode = WAL');
  db.run(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  )`);
  // One row per source; a row existing means connected. Token columns were added in Phase 2.
  db.run(`CREATE TABLE IF NOT EXISTS connections (
    source TEXT PRIMARY KEY,
    connected_at TEXT NOT NULL
  )`);
  addColumnIfMissing(db, 'connections', 'access_token', 'TEXT');
  addColumnIfMissing(db, 'connections', 'refresh_token', 'TEXT');
  addColumnIfMissing(db, 'connections', 'expires_at', 'TEXT');
  addColumnIfMissing(db, 'connections', 'vendor_user_id', 'TEXT');
  addColumnIfMissing(db, 'connections', 'scope', 'TEXT');
  // The sync log: one row per attempt, the only record of freshness.
  db.run(`CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    ok INTEGER NOT NULL,
    message TEXT
  )`);
  db.run('CREATE INDEX IF NOT EXISTS sync_runs_source_finished ON sync_runs (source, finished_at)');
  // Where each source's streams resume; the cursor is JSON the adapter owns.
  db.run(`CREATE TABLE IF NOT EXISTS sync_cursors (
    source TEXT NOT NULL,
    stream TEXT NOT NULL,
    cursor TEXT NOT NULL,
    PRIMARY KEY (source, stream)
  )`);
  // Every record a source returned, as received, keyed by the vendor's own id.
  db.run(`CREATE TABLE IF NOT EXISTS raw_records (
    source TEXT NOT NULL,
    kind TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (source, kind, vendor_id)
  )`);
  // Body measures (weight is type 1), value and power-of-ten unit exactly as the vendor sent them.
  db.run(`CREATE TABLE IF NOT EXISTS body_measures (
    source TEXT NOT NULL,
    group_id TEXT NOT NULL,
    type INTEGER NOT NULL,
    measured_at TEXT NOT NULL,
    value INTEGER NOT NULL,
    unit INTEGER NOT NULL,
    PRIMARY KEY (source, group_id, type)
  )`);
  db.run('CREATE INDEX IF NOT EXISTS body_measures_type_measured ON body_measures (type, measured_at)');
  // A source's daily measures (sleep, readiness, activity and strength scores, steps), built from its raw records.
  db.run(`CREATE TABLE IF NOT EXISTS daily_scores (
    source TEXT NOT NULL,
    day TEXT NOT NULL,
    sleep_score INTEGER,
    readiness_score INTEGER,
    activity_score INTEGER,
    PRIMARY KEY (source, day)
  )`);
  addColumnIfMissing(db, 'daily_scores', 'steps', 'INTEGER');
  // Tonal's overall strength score; REAL because Tonal's scores can be fractional.
  addColumnIfMissing(db, 'daily_scores', 'strength_score', 'REAL');
  // Tonal's regional strength scores, beside the overall one.
  addColumnIfMissing(db, 'daily_scores', 'strength_upper', 'REAL');
  addColumnIfMissing(db, 'daily_scores', 'strength_lower', 'REAL');
  addColumnIfMissing(db, 'daily_scores', 'strength_core', 'REAL');
  // A source's current strength score per muscle: a snapshot, replaced whole on each sync.
  db.run(`CREATE TABLE IF NOT EXISTS muscle_scores (
    source TEXT NOT NULL,
    muscle TEXT NOT NULL,
    region TEXT NOT NULL CHECK (region IN ('upper', 'lower', 'core')),
    score REAL NOT NULL,
    updated_at TEXT,
    PRIMARY KEY (source, muscle)
  )`);
  // One common summary per training workout, whatever the source (see WorkoutSummary).
  db.run(`CREATE TABLE IF NOT EXISTS workout_summaries (
    source TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    kind TEXT NOT NULL,
    workout_type TEXT NOT NULL,
    name TEXT,
    duration_s REAL,
    calories REAL,
    distance_m REAL,
    avg_hr REAL,
    max_hr REAL,
    output REAL,
    effort REAL,
    PRIMARY KEY (source, vendor_id)
  )`);
  addColumnIfMissing(db, 'workout_summaries', 'custom', 'INTEGER');
  addColumnIfMissing(db, 'workout_summaries', 'program', 'TEXT');
  addColumnIfMissing(db, 'workout_summaries', 'exercise_count', 'INTEGER');
  addColumnIfMissing(db, 'workout_summaries', 'volume_kg', 'REAL');
  db.run('CREATE INDEX IF NOT EXISTS workout_summaries_started ON workout_summaries (started_at)');
  // The common workout record's per-movement level (see WorkoutMovement).
  db.run(`CREATE TABLE IF NOT EXISTS workout_movements (
    source TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    movement_id TEXT NOT NULL,
    movement TEXT,
    muscle_group TEXT,
    sets INTEGER NOT NULL,
    volume_kg REAL,
    PRIMARY KEY (source, vendor_id, movement_id)
  )`);
  // The person's choices, one row per key; the value is JSON that settings.ts owns.
  db.run(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);
  return db;
}

/** Schema changes are additive: add a column to a table an older version created. */
function addColumnIfMissing(db: Database, table: string, column: string, decl: string): void {
  const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

/** Store one record as received; a repeat replaces it, so syncing twice never duplicates. */
export function upsertRaw(
  db: Database,
  rec: { source: string; kind: string; vendorId: string; payload: unknown; fetchedAt: Date },
): void {
  db.query(
    `INSERT INTO raw_records (source, kind, vendor_id, payload, fetched_at)
     VALUES ($source, $kind, $vendorId, $payload, $fetchedAt)
     ON CONFLICT (source, kind, vendor_id) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`,
  ).run({
    source: rec.source,
    kind: rec.kind,
    vendorId: rec.vendorId,
    payload: JSON.stringify(rec.payload),
    fetchedAt: rec.fetchedAt.toISOString(),
  });
}

/**
 * The common workout record every source writes (Oura and Tonal now, Peloton later), so shared
 * views read one place. Times are ISO-8601 UTC; a field the source does not report is null.
 */
export type WorkoutSummary = {
  source: string;
  vendorId: string;
  startedAt: string;
  endedAt: string;
  /** The source's own activity name, as received. */
  kind: string;
  workoutType: WorkoutType;
  name: string | null;
  durationS: number | null;
  calories: number | null;
  distanceM: number | null;
  avgHr: number | null;
  maxHr: number | null;
  output: number | null;
  effort: number | null;
  /** Whether the person made the workout themselves rather than taking it from a program. */
  custom: boolean | null;
  /** The program, series or category the workout belongs to. */
  program: string | null;
  exerciseCount: number | null;
  /** Total volume lifted, in kg; a source that reports pounds converts in its normalizer. */
  volumeKg: number | null;
};

/** The one writer of the common workout record; a repeat replaces it. */
export function upsertWorkoutSummary(db: Database, w: WorkoutSummary): void {
  db.query(
    `INSERT OR REPLACE INTO workout_summaries (source, vendor_id, started_at, ended_at, kind, workout_type, name,
       duration_s, calories, distance_m, avg_hr, max_hr, output, effort, custom, program, exercise_count, volume_kg)
     VALUES ($source, $vendorId, $startedAt, $endedAt, $kind, $workoutType, $name,
       $durationS, $calories, $distanceM, $avgHr, $maxHr, $output, $effort, $custom, $program, $exerciseCount, $volumeKg)`,
  ).run({ ...w, custom: w.custom === null ? null : w.custom ? 1 : 0 });
}

/**
 * Part of the common workout record, for a source that knows it: what one workout did per movement.
 * Keyed by the workout's `source` and `vendorId` in workout_summaries; a field the source does not
 * report is null.
 */
export type WorkoutMovement = {
  /** The source's own movement id. */
  movementId: string;
  movement: string | null;
  /** The movement's primary muscle group. */
  muscleGroup: string | null;
  sets: number;
  /** Volume lifted in this movement, in kg. */
  volumeKg: number | null;
};

/** The one writer of a workout's movements: replaces them all, so a repeat leaves the same rows. */
export function replaceWorkoutMovements(db: Database, source: string, vendorId: string, rows: WorkoutMovement[]): void {
  db.transaction(() => {
    db.query('DELETE FROM workout_movements WHERE source = ? AND vendor_id = ?').run(source, vendorId);
    const insert = db.query(
      `INSERT INTO workout_movements (source, vendor_id, movement_id, movement, muscle_group, sets, volume_kg)
       VALUES ($source, $vendorId, $movementId, $movement, $muscleGroup, $sets, $volumeKg)`,
    );
    for (const r of rows) insert.run({ source, vendorId, ...r });
  })();
}

export type Region = 'upper' | 'lower' | 'core';

/** A source's current strength score for one muscle. */
export type MuscleScore = { muscle: string; region: Region; score: number; updatedAt: string | null };

/** The one writer of muscle_scores: a source's snapshot replaces its previous one whole. */
export function replaceMuscleScores(db: Database, source: string, rows: MuscleScore[]): void {
  db.transaction(() => {
    db.query('DELETE FROM muscle_scores WHERE source = ?').run(source);
    const insert = db.query(
      `INSERT INTO muscle_scores (source, muscle, region, score, updated_at)
       VALUES ($source, $muscle, $region, $score, $updatedAt)`,
    );
    for (const r of rows) insert.run({ source, ...r });
  })();
}

/** Upsert a day's measures, changing only the ones given. */
export function upsertDailyScores(
  db: Database,
  s: {
    source: string;
    day: string;
    sleep?: number | null;
    readiness?: number | null;
    activity?: number | null;
    steps?: number | null;
    strength?: number | null;
    strengthUpper?: number | null;
    strengthLower?: number | null;
    strengthCore?: number | null;
  },
): void {
  const columns = {
    sleep_score: s.sleep,
    readiness_score: s.readiness,
    activity_score: s.activity,
    steps: s.steps,
    strength_score: s.strength,
    strength_upper: s.strengthUpper,
    strength_lower: s.strengthLower,
    strength_core: s.strengthCore,
  };
  const given = Object.entries(columns).filter(([, v]) => v !== undefined);
  const names = given.map(([k]) => k);
  db.query(
    `INSERT INTO daily_scores (source, day${names.map((n) => `, ${n}`).join('')})
     VALUES (?, ?${names.map(() => ', ?').join('')})
     ON CONFLICT (source, day) DO ${
       names.length ? `UPDATE SET ${names.map((n) => `${n} = excluded.${n}`).join(', ')}` : 'NOTHING'
     }`,
  ).run(s.source, s.day, ...given.map(([, v]) => v ?? null));
}

export function readCursor<T>(db: Database, source: string, stream: string): T | null {
  const row = db
    .query<{ cursor: string }, [string, string]>('SELECT cursor FROM sync_cursors WHERE source = ? AND stream = ?')
    .get(source, stream);
  return row ? (JSON.parse(row.cursor) as T) : null;
}

export function writeCursor(db: Database, source: string, stream: string, cursor: unknown): void {
  db.query(
    `INSERT INTO sync_cursors (source, stream, cursor) VALUES (?, ?, ?)
     ON CONFLICT (source, stream) DO UPDATE SET cursor = excluded.cursor`,
  ).run(source, stream, JSON.stringify(cursor));
}

export function recordEvent(db: Database, type: EventType, at: Date = new Date()): void {
  db.query('INSERT INTO events (type, at) VALUES ($type, $at)').run({ type, at: at.toISOString() });
}

/** The server's local calendar date (follows `TZ`; unset means UTC). */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A `YYYY-MM-DD` date as the server-local midnight starting it. */
const atMidnight = (day: string): Date => {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** The server-local date `n` days after `day` (before it when negative); safe across DST. */
export function addDays(day: string, n: number): string {
  const d = atMidnight(day);
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

/** Whole calendar days from `from` to `to` (server-local `YYYY-MM-DD`); a DST day still counts as one. */
export function daysBetween(from: string, to: string): number {
  return Math.round((atMidnight(to).getTime() - atMidnight(from).getTime()) / 86_400_000);
}

/** The Sunday starting the week that holds `day`: weeks are server-local and start on Sunday. */
export function weekStart(day: string): string {
  return addDays(day, -atMidnight(day).getDay());
}

/**
 * Days of use: the number of distinct local dates, among today and the
 * `windowDays - 1` dates before it, with at least one use event.
 */
export function daysUsed(db: Database, now: Date = new Date(), windowDays = 28): number {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (windowDays - 1));
  const firstDate = localDate(first);
  // Over-fetch by a day so DST shifts can't drop an event; the date filter below is exact.
  const since = new Date(first.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const placeholders = USE_EVENTS.map(() => '?').join(', ');
  const rows = db
    .query<{ at: string }, string[]>(`SELECT at FROM events WHERE type IN (${placeholders}) AND at >= ?`)
    .all(...USE_EVENTS, since);
  const days = new Set<string>();
  for (const { at } of rows) {
    const date = localDate(new Date(at));
    if (date >= firstDate) days.add(date);
  }
  return days.size;
}
