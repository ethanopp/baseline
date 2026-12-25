import type { Database } from 'bun:sqlite';
import { nameKey } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';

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
  if (keys.size === 0 || connected.length === 0) return [];
  return db
    .query<{ kind: string }, string[]>(`SELECT DISTINCT kind FROM workout_summaries WHERE source IN (${marks(connected)})`)
    .all(...connected)
    .map((r) => r.kind)
    .filter((k) => keys.has(nameKey(k)));
}

/**
 * Every workout record of the connected sources, each with `excluded` (1 when its kind is
 * unticked in Settings, else 0). For Workout History, which lists every workout, and for
 * "does this source record workouts at all", which an unticked kind does not change.
 */
export function connectedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  if (connected.length === 0) return { sql: '(SELECT *, 0 AS excluded FROM workout_summaries WHERE 0)', params: [] };
  const excluded = excludedKinds(db, connected);
  const flag = excluded.length ? `kind IN (${marks(excluded)})` : '0';
  return {
    sql: `(SELECT *, ${flag} AS excluded FROM workout_summaries WHERE source IN (${marks(connected)}))`,
    params: [...excluded, ...connected],
  };
}

/**
 * The workout records every figure the app computes counts: the connected sources' records less
 * the unticked kinds. The only place that decides which workouts count; nothing is deleted, so
 * ticking a kind again brings its workouts straight back.
 */
export function countedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const all = connectedWorkouts(db, connected);
  return { sql: `(SELECT * FROM ${all.sql} WHERE NOT excluded)`, params: all.params };
}

/** One entry of Settings' Workout types list. */
export type WorkoutKind = { key: string; label: string };

/**
 * Every distinct workout kind across the connected sources, one per key (so 'Walking' and
 * 'walking' are one), labelled by its alphabetically first spelling, sorted by label.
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
  return [...byKey].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
}
