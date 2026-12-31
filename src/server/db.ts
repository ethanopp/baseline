import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ReportedMuscles } from './muscles';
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
  // A part of a successful run that failed while the rest was stored (SyncOutcome.error).
  addColumnIfMissing(db, 'sync_runs', 'error', 'TEXT');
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
  // A source's daily measures (sleep, readiness, activity and strength scores, steps, resting heart
  // rate, HRV, VO2 max), built from its raw records.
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
  // The night's resting heart rate (the lowest in its main sleep, bpm) and average HRV (rMSSD, ms).
  addColumnIfMissing(db, 'daily_scores', 'resting_hr', 'INTEGER');
  addColumnIfMissing(db, 'daily_scores', 'hrv', 'INTEGER');
  // VO2 max, ml/kg/min; REAL because estimates can be fractional.
  addColumnIfMissing(db, 'daily_scores', 'vo2_max', 'REAL');
  // A source's current strength score per muscle: a snapshot, replaced whole on each sync.
  db.run(`CREATE TABLE IF NOT EXISTS muscle_scores (
    source TEXT NOT NULL,
    muscle TEXT NOT NULL,
    region TEXT NOT NULL CHECK (region IN ('upper', 'lower', 'core')),
    score REAL NOT NULL,
    updated_at TEXT,
    PRIMARY KEY (source, muscle)
  )`);
  // A source's current muscle readiness, 0 to 100 (100 recovered), by the source's own muscle name;
  // replaced whole from its raw record. `read_at` is when the source was asked.
  db.run(`CREATE TABLE IF NOT EXISTS muscle_readiness (
    source TEXT NOT NULL,
    muscle TEXT NOT NULL,
    score REAL NOT NULL,
    read_at TEXT NOT NULL,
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
  addColumnIfMissing(db, 'workout_summaries', 'hr_series', 'TEXT');
  addColumnIfMissing(db, 'workout_summaries', 'intensity', 'TEXT');
  // JSON ReportedMuscles (muscles.ts): the muscles the source reported, by its own names, with
  // their weights; read through sharesOf.
  addColumnIfMissing(db, 'workout_summaries', 'muscle_shares', 'TEXT');
  // 1 when the source marks the record as a copy imported from elsewhere (Peloton's Apple Health
  // imports), 0 when it marks it as its own recording, NULL when it does not say. Merging reads it.
  addColumnIfMissing(db, 'workout_summaries', 'imported', 'INTEGER');
  // The length of the class the record was taken from, in seconds, where the source records one
  // (Peloton's `ride.duration`); NULL otherwise. Merging's restart rule reads it.
  addColumnIfMissing(db, 'workout_summaries', 'planned_s', 'REAL');
  db.run('CREATE INDEX IF NOT EXISTS workout_summaries_started ON workout_summaries (started_at)');
  // The common per-set record: one row per recorded set of a workout in workout_summaries (see WorkoutSet).
  db.run(`CREATE TABLE IF NOT EXISTS workout_sets (
    source TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    movement_id TEXT,
    muscles TEXT NOT NULL,
    PRIMARY KEY (source, vendor_id, idx)
  )`);
  // One row per strength set, built from raw records by each source's normalizer; weights in kg.
  db.run(`CREATE TABLE IF NOT EXISTS strength_sets (
    source TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    movement_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    weight_kg REAL,
    reps INTEGER,
    one_rep_max_kg REAL,
    PRIMARY KEY (source, activity_id, position)
  )`);
  addColumnIfMissing(db, 'strength_sets', 'volume_kg', 'REAL');
  addColumnIfMissing(db, 'strength_sets', 'duration_s', 'REAL');
  db.run('CREATE INDEX IF NOT EXISTS strength_sets_movement ON strength_sets (source, movement_id, started_at)');
  // What a source says about each movement, built from raw records by its normalizer.
  db.run(`CREATE TABLE IF NOT EXISTS movements (
    source TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    name TEXT,
    muscle_groups TEXT NOT NULL,
    equipment TEXT,
    PRIMARY KEY (source, vendor_id)
  )`);
  // The person's manual merges and splits: each record they placed and the group it is in. Written
  // only by placeWorkouts; workout_summaries is never touched by it.
  db.run(`CREATE TABLE IF NOT EXISTS workout_placements (
    source TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    grp TEXT NOT NULL,
    PRIMARY KEY (source, vendor_id)
  )`);
  // A record the vendor no longer lists, as a complete read of its list showed (see reconcileGone).
  // `kind` is the record family (GONE_KINDS), not the raw kind. Nothing stored is deleted: the raw
  // record and what was built from it stay, and a later listing removes the row.
  db.run(`CREATE TABLE IF NOT EXISTS gone_at_source (
    source TEXT NOT NULL,
    kind TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    gone_at TEXT NOT NULL,
    PRIMARY KEY (source, kind, vendor_id)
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

/**
 * The record families a gone_at_source row can name. A 'workout' row hides the workout_summaries
 * row with the same source and vendor_id, whatever raw kind the source lists it under: the summary
 * stays and connectedWorkouts leaves it out. A 'record' row keeps the raw record with the same
 * source and vendor_id out of everything its source's normalizer builds (daily figures): the
 * normalizer reads raw records through liveRaw, so a raw record marked 'record' is not built at all.
 */
export const GONE_KINDS = ['workout', 'record'] as const;
export type GoneKind = (typeof GONE_KINDS)[number];

/**
 * The parsed payloads of a source's raw records of one kind that its vendor still lists: those
 * with no gone_at_source row of family 'record'. The one place that decides a raw record is live;
 * normalizers read through it.
 */
export function liveRaw(db: Database, source: string, kind: string): unknown[] {
  return db
    .query<{ payload: string }, [string, string]>(
      `SELECT payload FROM raw_records r WHERE source = ?1 AND kind = ?2 AND NOT EXISTS (
         SELECT 1 FROM gone_at_source g WHERE g.source = r.source AND g.kind = 'record' AND g.vendor_id = r.vendor_id
       )`,
    )
    .all(source, kind)
    .map((r) => JSON.parse(r.payload) as unknown);
}

/**
 * The only writer of gone_at_source, given the ids of one complete read of a vendor's list: every
 * stored record of raw kind `stream` that the read covered and did not list is marked gone (keeping
 * the first `gone_at`), and every listed one is unmarked. The read covers the whole list, or, when
 * `within` is given, the stored records whose payload it accepts (a read of one date range). Runs
 * in the caller's transaction.
 */
export function reconcileGone(
  db: Database,
  read: {
    source: string;
    kind: GoneKind;
    stream: string;
    listed: ReadonlySet<string>;
    at: Date;
    within?: (payload: unknown) => boolean;
  },
): void {
  const { source, kind, stream, listed, within } = read;
  const stored = db
    .query<{ id: string; payload: string }, [string, string]>(
      'SELECT vendor_id AS id, payload FROM raw_records WHERE source = ? AND kind = ?',
    )
    .all(source, stream);
  const mark = db.query(
    'INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
  );
  for (const { id, payload } of stored) {
    if (listed.has(id) || (within && !within(JSON.parse(payload)))) continue;
    mark.run(source, kind, id, read.at.toISOString());
  }
  const unmark = db.query('DELETE FROM gone_at_source WHERE source = ? AND kind = ? AND vendor_id = ?');
  for (const id of listed) unmark.run(source, kind, id);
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

/** How hard a workout was, in the words a source reports it (Oura's `intensity`). */
export const INTENSITIES = ['easy', 'moderate', 'hard'] as const;
export type Intensity = (typeof INTENSITIES)[number];

/**
 * The common workout record every source writes (Oura, Tonal and Peloton), so shared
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
  /** Total work, in kilojoules (what Peloton reports). */
  output: number | null;
  effort: number | null;
  /** Whether the person made the workout themselves rather than taking it from a program. */
  custom: boolean | null;
  /** The program, series or category the workout belongs to. */
  program: string | null;
  exerciseCount: number | null;
  /** Total volume lifted, in kg; a source that reports pounds converts in its normalizer. */
  volumeKg: number | null;
  /** Heart rate during the workout as [seconds from start, bpm], oldest first. */
  hrSeries: [number, number][] | null;
  /** How hard the source says the workout was. */
  intensity: Intensity | null;
  /**
   * The muscles the source reported, by its own names, with their weights (Peloton's class muscle
   * scores); read through sharesOf. Null or absent when it does not report them.
   */
  muscleShares?: ReportedMuscles | null;
  /**
   * Whether the source marks this record as a copy imported from another app (true) or as its own
   * recording (false). Null or absent when it does not say.
   */
  imported?: boolean | null;
  /**
   * The length of the class the record was taken from, in seconds, where the source records one.
   * Never the time actually run, which is `startedAt` to `endedAt`. Null or absent otherwise.
   */
  plannedS?: number | null;
};

/** The one writer of the common workout record; a repeat replaces it. */
export function upsertWorkoutSummary(db: Database, w: WorkoutSummary): void {
  db.query(
    `INSERT OR REPLACE INTO workout_summaries (source, vendor_id, started_at, ended_at, kind, workout_type, name,
       duration_s, calories, distance_m, avg_hr, max_hr, output, effort, custom, program, exercise_count, volume_kg,
       hr_series, intensity, muscle_shares, imported, planned_s)
     VALUES ($source, $vendorId, $startedAt, $endedAt, $kind, $workoutType, $name,
       $durationS, $calories, $distanceM, $avgHr, $maxHr, $output, $effort, $custom, $program, $exerciseCount, $volumeKg,
       $hrSeries, $intensity, $muscleShares, $imported, $plannedS)`,
  ).run({
    ...w,
    custom: w.custom === null ? null : w.custom ? 1 : 0,
    hrSeries: w.hrSeries === null ? null : JSON.stringify(w.hrSeries),
    muscleShares: w.muscleShares ? JSON.stringify(w.muscleShares) : null,
    imported: w.imported === null || w.imported === undefined ? null : w.imported ? 1 : 0,
    plannedS: w.plannedS ?? null,
  });
}

/**
 * The common per-set record, for a source that records sets (Tonal now): the set's movement and
 * the muscle names its movement works, as the source reported them (empty when it did not say);
 * read through muscleOf.
 */
export type WorkoutSet = { movementId: string | null; muscles: string[] };

/** The one writer of a workout's sets: replaces them all, so syncing twice leaves the same rows. */
export function replaceWorkoutSets(db: Database, source: string, vendorId: string, sets: readonly WorkoutSet[]): void {
  db.query('DELETE FROM workout_sets WHERE source = ? AND vendor_id = ?').run(source, vendorId);
  const insert = db.query('INSERT INTO workout_sets (source, vendor_id, idx, movement_id, muscles) VALUES (?, ?, ?, ?, ?)');
  sets.forEach((s, i) => insert.run(source, vendorId, i, s.movementId, JSON.stringify(s.muscles)));
}

/** One set of a strength workout. Weights are in kg; a source that reports pounds converts in its normalizer. */
export type StrengthSet = {
  movementId: string;
  /** The workout's start, ISO-8601 UTC. */
  startedAt: string;
  weightKg: number | null;
  /** The source's own volume for this set, kg; null when it gives none. Never derived from weight × reps. */
  volumeKg: number | null;
  reps: number | null;
  /** The source's own estimated one-rep max for this set, when it gives one. */
  oneRepMaxKg: number | null;
  /** Seconds spent on the set itself; null when the source gives none, or for a pause it lists as a set. */
  durationS: number | null;
};

/**
 * The one writer of a workout's sets: replaces all of them, in order, so a shorter list leaves no
 * stale rows and writing the same sets twice leaves the same rows.
 */
export function replaceStrengthSets(db: Database, source: string, activityId: string, sets: readonly StrengthSet[]): void {
  db.query('DELETE FROM strength_sets WHERE source = ? AND activity_id = ?').run(source, activityId);
  const insert = db.query(
    `INSERT INTO strength_sets (source, activity_id, position, movement_id, started_at, weight_kg, volume_kg, reps, one_rep_max_kg, duration_s)
     VALUES ($source, $activityId, $position, $movementId, $startedAt, $weightKg, $volumeKg, $reps, $oneRepMaxKg, $durationS)`,
  );
  sets.forEach((s, position) => insert.run({ source, activityId, position, ...s }));
}

/** What a source says about one movement; unknown fields are null, unknown muscle groups empty. */
export type MovementInfo = {
  source: string;
  vendorId: string;
  name: string | null;
  muscleGroups: string[];
  equipment: string | null;
};

/** The one writer of movement info; a repeat replaces it. */
export function upsertMovement(db: Database, m: MovementInfo): void {
  db.query(
    `INSERT OR REPLACE INTO movements (source, vendor_id, name, muscle_groups, equipment)
     VALUES ($source, $vendorId, $name, $muscleGroups, $equipment)`,
  ).run({ ...m, muscleGroups: JSON.stringify(m.muscleGroups) });
}

/**
 * The one writer of workout_placements: each group of records becomes one hand-made workout, under
 * a new group id, so a record placed earlier and not named here never ends up with these. Placing a
 * record again moves it out of its old group. Splitting is a group per record.
 */
export function placeWorkouts(db: Database, groups: readonly (readonly { source: string; vendorId: string }[])[]): void {
  const upsert = db.query('INSERT OR REPLACE INTO workout_placements (source, vendor_id, grp) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const group of groups) {
      const grp = crypto.randomUUID();
      for (const m of group) upsert.run(m.source, m.vendorId, grp);
    }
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

/** A source's current readiness for one muscle, 0 to 100 (100 recovered), by the source's own name. */
export type MuscleReadiness = { muscle: string; score: number };

/** The one writer of muscle_readiness: a source's reading, taken at `readAt`, replaces its previous one whole. */
export function replaceMuscleReadiness(db: Database, source: string, rows: MuscleReadiness[], readAt: string): void {
  db.transaction(() => {
    db.query('DELETE FROM muscle_readiness WHERE source = ?').run(source);
    const insert = db.query(
      'INSERT INTO muscle_readiness (source, muscle, score, read_at) VALUES ($source, $muscle, $score, $readAt)',
    );
    for (const r of rows) insert.run({ source, ...r, readAt });
  })();
}

/** One day's measures from one source; a measure left out is not changed by upsertDailyScores. */
export type DailyScores = {
  day: string;
  sleep?: number | null;
  readiness?: number | null;
  activity?: number | null;
  steps?: number | null;
  strength?: number | null;
  strengthUpper?: number | null;
  strengthLower?: number | null;
  strengthCore?: number | null;
  restingHr?: number | null;
  hrv?: number | null;
  vo2Max?: number | null;
};

/**
 * Replace a source's daily_scores rows whole with `rows`, in the caller's transaction. daily_scores
 * is built from raw records, so replacing a source's rows deletes nothing stored; a day with no row
 * here (every document behind it gone at the source) has none afterwards.
 */
export function replaceDailyScores(db: Database, source: string, rows: DailyScores[]): void {
  db.transaction(() => {
    db.query('DELETE FROM daily_scores WHERE source = ?').run(source);
    for (const row of rows) upsertDailyScores(db, { source, ...row });
  })();
}

/** Upsert a day's measures, changing only the ones given. */
export function upsertDailyScores(db: Database, s: DailyScores & { source: string }): void {
  const columns = {
    sleep_score: s.sleep,
    readiness_score: s.readiness,
    activity_score: s.activity,
    steps: s.steps,
    strength_score: s.strength,
    strength_upper: s.strengthUpper,
    strength_lower: s.strengthLower,
    strength_core: s.strengthCore,
    resting_hr: s.restingHr,
    hrv: s.hrv,
    vo2_max: s.vo2Max,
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

/** One attempt in the sync log; the only writer of sync_runs. */
export function recordSyncRun(
  db: Database,
  run: {
    source: string;
    startedAt: Date;
    finishedAt: Date;
    ok: boolean;
    message: string | null;
    /** A part of a successful run that failed while the rest was stored. */
    error?: string | null;
  },
): void {
  db.query('INSERT INTO sync_runs (source, started_at, finished_at, ok, message, error) VALUES (?, ?, ?, ?, ?, ?)').run(
    run.source,
    run.startedAt.toISOString(),
    run.finishedAt.toISOString(),
    run.ok ? 1 : 0,
    run.message,
    run.error ?? null,
  );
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
export const atMidnight = (day: string): Date => {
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
