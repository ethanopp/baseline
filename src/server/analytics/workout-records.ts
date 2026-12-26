import type { Database } from 'bun:sqlite';
import { nameKey } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';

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
 * Every workout record of the connected sources, each with `excluded` (1 when its kind is
 * unticked in Settings, else 0). For Workout History, which lists every workout, and for
 * "do the connected sources record workouts of a type" (`connectedWorkoutTypes`), which an
 * unticked kind does not change.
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
 * The workout records every figure the app computes counts: the connected sources' records less
 * the unticked kinds. The only place that decides which workouts count; nothing is deleted, so
 * ticking a kind again brings its workouts straight back.
 */
export function countedWorkouts(db: Database, connected: readonly SourceId[]): Relation {
  const all = connectedWorkouts(db, connected);
  return { sql: `(SELECT * FROM ${all.sql} WHERE NOT excluded)`, params: all.params };
}

/** A workout record's identity in time, as `oneRecordPerSession` reads it. */
type Timed = { source: SourceId; startedAt: string; endedAt: string };

/**
 * One record per session: a record is left out when it overlaps in time (back to back is not an
 * overlap) a record kept from a different source earlier in `order`, so Tonal's stands for a
 * session Oura recorded too. Records of one source never drop each other, and a record dropped
 * never drops another. Returned in input order. Phase 6 replaces this with merged workouts; until
 * then the muscle map and the Weekly view read it.
 */
export function oneRecordPerSession<T extends Timed>(rows: readonly T[], order: readonly SourceId[]): T[] {
  const span = (r: T) => [Date.parse(r.startedAt), Date.parse(r.endedAt)] as const;
  const rank = (r: T) => {
    const i = order.indexOf(r.source);
    return i === -1 ? order.length : i;
  };
  const kept = new Set<T>();
  for (const r of [...rows].sort((a, b) => rank(a) - rank(b) || span(a)[0] - span(b)[0])) {
    const [start, end] = span(r);
    const overlaps = [...kept].some((k) => {
      const [kStart, kEnd] = span(k);
      return k.source !== r.source && start < kEnd && kStart < end;
    });
    if (!overlaps) kept.add(r);
  }
  return rows.filter((r) => kept.has(r));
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
