import type { Database } from 'bun:sqlite';
import { nameKey } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { kindLabel, WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { overridesIn } from './measures';
import { MERGED_COLUMNS, type MergeRecord, type MergedWorkout, type Placements, mergeWorkouts, recordKey } from './merge';

/**
 * A subquery of workout records to put in a FROM or JOIN as `${r.sql} w`, with the values for its
 * placeholders in order. The relation sits before any WHERE of the outer query, so its params come
 * first: `.all(...r.params, from)`.
 */
export type Relation = { sql: string; params: string[] };

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

/** The raw kinds of the connected sources' workouts whose key the person has unticked. */
function excludedKinds(db: Database, connected: readonly SourceId[]): string[] {
  const keys = new Set(readSettings(db).excludedKinds);
  if (keys.size === 0) return [];
  return db
    .query<{ kind: string }, string[]>(`SELECT DISTINCT kind FROM workout_summaries WHERE source IN (${marks(connected)})`)
    .all(...connected)
    .map((r) => r.kind)
    .filter((k) => keys.has(nameKey(k)));
}

/**
 * Every workout record of the connected sources, as each source stored it (unmerged), each with
 * `excluded` (1 when its kind is unticked in Settings, else 0). What merging reads, and what
 * answers "what do the connected sources record" (`connectedWorkoutTypes`, `workoutKinds`), which
 * neither merging nor an unticked kind changes.
 */
export function connectedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const excluded = excludedKinds(db, connected);
  const flag = excluded.length ? `kind IN (${marks(excluded)})` : '0';
  return {
    sql: `(SELECT *, ${flag} AS excluded FROM workout_summaries WHERE source IN (${marks(connected)}))`,
    params: [...excluded, ...connected],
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
  return mergeWorkouts(records, overridesIn(db), placementsIn(db, connected));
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
 * Every distinct workout kind across the connected sources, one per key (so 'Walking' and
 * 'walking' are one), labelled by the `kindLabel` of its alphabetically first spelling, sorted by label.
 */
export function workoutKinds(db: Database, connected: readonly SourceId[]): WorkoutKind[] {
  const w = connectedWorkouts(db, connected);
  const byKey = new Map<string, string>();
  for (const { kind } of db
    .query<{ kind: string }, string[]>(`SELECT DISTINCT kind FROM ${w.sql} ORDER BY kind`)
    .all(...w.params)) {
    const key = nameKey(kind);
    if (!byKey.has(key)) byKey.set(key, kind);
  }
  return [...byKey].map(([key, kind]) => ({ key, label: kindLabel(kind) })).sort((a, b) => a.label.localeCompare(b.label));
}
