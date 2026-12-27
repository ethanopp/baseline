import type { Database } from 'bun:sqlite';
import { countsKind, readSettings } from '../settings';
import type { SourceId } from '../sources';
import { kindKey, kindLabel, TYPE_LABELS, WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { overridesIn } from './measures';
import { MERGED_COLUMNS, type MergeRecord, type MergedWorkout, type Placements, mergeWorkouts, recordKey } from './merge';

/**
 * A subquery of workout records to put in a FROM or JOIN as `${r.sql} w`, with the values for its
 * placeholders in order. The relation sits before any WHERE of the outer query, so its params come
 * first: `.all(...r.params, from)`.
 */
export type Relation = { sql: string; params: string[] };

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

/** The (kind, workout type) pairs of the connected sources' workouts whose Settings entry is unticked. */
function excludedKinds(db: Database, connected: readonly SourceId[]): [string, string][] {
  const settings = readSettings(db);
  return db
    .query<{ kind: string; type: string }, string[]>(
      `SELECT DISTINCT kind, workout_type AS type FROM workout_summaries WHERE source IN (${marks(connected)})`,
    )
    .all(...connected)
    .filter((r) => !countsKind(settings, kindKey(r.kind, r.type)))
    .map((r) => [r.kind, r.type]);
}

/**
 * Every workout record of the connected sources, as each source stored it (unmerged), each with
 * `excluded` (1 when its Workout types entry, `kindKey`, is unticked in Settings, else 0). What
 * merging reads, and what answers "what do the connected sources record" (`connectedWorkoutTypes`,
 * `workoutKinds`), which neither merging nor an unticked kind changes.
 */
export function connectedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const excluded = excludedKinds(db, connected);
  const flag = excluded.length ? `(kind, workout_type) IN (VALUES ${excluded.map(() => '(?, ?)').join(', ')})` : '0';
  return {
    sql: `(SELECT *, ${flag} AS excluded FROM workout_summaries WHERE source IN (${marks(connected)}))`,
    params: [...excluded.flat(), ...connected],
  };
}

/**
 * The workout types the connected sources have any record of, in WORKOUT_TYPES order. Read before
 * unticking, so unticking a kind never hides a tab.
 */
export function connectedWorkoutTypes(db: Database, connected: readonly SourceId[]): WorkoutType[] {
  const w = connectedWorkouts(db, connected);
  const found = new Set(
    db
      .query<{ type: string }, string[]>(`SELECT DISTINCT workout_type AS type FROM ${w.sql} w`)
      .all(...w.params)
      .map((r) => r.type),
  );
  return WORKOUT_TYPES.filter((t) => found.has(t));
}

/**
 * The person's manual merges and splits for the connected sources' records (the only reader of
 * workout_placements). A disconnected source's rows are left out, as its records are.
 */
function placementsIn(db: Database, connected: readonly SourceId[]): Placements {
  const rows = db
    .query<{ source: string; vendor_id: string; grp: string }, string[]>(
      `SELECT source, vendor_id, grp FROM workout_placements WHERE source IN (${marks(connected)})`,
    )
    .all(...connected);
  return new Map(rows.map((r) => [recordKey(r.source, r.vendor_id), r.grp]));
}

/**
 * The connected sources' real-world workouts, oldest first, excluded ones included (`excluded` is
 * the lead record's flag): what `mergeWorkouts` makes of the stored records, the person's manual
 * merges and splits and the current measure ranks, worked out on every read, so neither a ranking
 * change nor a manual choice needs a sync. Each has `workout_summaries`' columns and `excluded`,
 * holding the lead's values and each measure resolved from the members, plus `id`, `members` (each
 * record with its own figures) and `<column>_source` for each resolved column (`MERGED_COLUMNS`).
 * For Workout History and a workout's sheet; every total reads it through `countedWorkouts`.
 */
export function mergedWorkoutList(db: Database, connected: readonly SourceId[]): MergedWorkout[] {
  const all = connectedWorkouts(db, connected);
  const records = db.query<MergeRecord, string[]>(`SELECT * FROM ${all.sql} w`).all(...all.params);
  return mergeWorkouts(records, overridesIn(db), placementsIn(db, connected), readSettings(db).minWorkoutMinutes * 60);
}

/** `mergedWorkoutList` as a relation, `members` as JSON. */
export function mergedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const merged = mergedWorkoutList(db, connected);
  const stored = db.query<{ name: string }, []>('PRAGMA table_info(workout_summaries)').all().map((c) => c.name);
  const columns = [...stored, 'excluded', ...MERGED_COLUMNS];
  return {
    sql: `(SELECT ${columns.map((c) => `json_extract(value, '$.${c}') AS ${c}`).join(', ')} FROM json_each(?))`,
    params: [JSON.stringify(merged)],
  };
}

/**
 * The workouts every figure the app computes counts: the merged workouts less those whose kind is
 * unticked. The only place that decides which workouts count; a session two sources recorded counts
 * once. Nothing is deleted, so ticking a kind again brings its workouts straight back, and every
 * source's own record stays as received.
 */
export function countedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const merged = mergedWorkouts(db, connected);
  return { sql: `(SELECT * FROM ${merged.sql} WHERE NOT excluded)`, params: merged.params };
}

/** One entry of Settings' Workout types list. */
export type WorkoutKind = { key: string; label: string };

/**
 * Every Workout types entry across the connected sources, one per `kindKey` (so 'Walking' and
 * 'walking' are one, and every warm-up or cool-down is the one 'Warm-up & cool-down' entry), a
 * kind labelled by the `kindLabel` of its alphabetically first spelling, sorted by label.
 */
export function workoutKinds(db: Database, connected: readonly SourceId[]): WorkoutKind[] {
  const w = connectedWorkouts(db, connected);
  const byKey = new Map<string, string>();
  for (const { kind, type } of db
    .query<{ kind: string; type: string }, string[]>(
      `SELECT DISTINCT kind, workout_type AS type FROM ${w.sql} ORDER BY kind`,
    )
    .all(...w.params)) {
    const key = kindKey(kind, type);
    if (!byKey.has(key)) byKey.set(key, type === 'warmup' ? TYPE_LABELS.warmup : kindLabel(kind));
  }
  return [...byKey].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
}
