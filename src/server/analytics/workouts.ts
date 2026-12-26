import type { Database } from 'bun:sqlite';
import { daysBetween, localDate } from '../db';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { workoutSources } from './overview';
import { mergedWorkouts } from './workout-records';

/** How many workouts the list shows first, and how many more each "Show more" adds. */
export const HISTORY_PAGE = 20;
/** The most pages one request may ask for (1000 workouts). */
export const HISTORY_MAX_PAGES = 50;

/**
 * One row of Workout History: one merged workout (workout-records.ts), a session two sources
 * recorded listed once. A field no member reports is null.
 */
export type HistoryWorkout = {
  /** The merged workout's id. */
  id: string;
  /** The lead record's source. */
  source: SourceId;
  sourceLabel: string;
  /** The workout's name, else the source's activity name. */
  name: string;
  /** The source's own activity name (a discipline, say), as received. */
  kind: string;
  custom: boolean | null;
  program: string | null;
  workoutType: WorkoutType;
  durationS: number | null;
  exerciseCount: number | null;
  /** Total volume lifted, in kg; the screen converts it to the person's units. */
  volumeKg: number | null;
  /** Total output in kJ. */
  output: number | null;
  startedAt: string;
  /** The server-local date the workout started. */
  day: string;
  /** Calendar days from `day` to today; 0 is today. */
  daysAgo: number;
  /** Its kind is unticked in Settings, so no figure counts it; it is still listed. */
  excluded: boolean;
};

/**
 * Newest first; `more` says older workouts exist beyond these. `sources` are the connected sources
 * that record workouts, which the list can be filtered by.
 */
export type WorkoutHistory = {
  workouts: HistoryWorkout[];
  more: boolean;
  sources: { id: SourceId; label: string }[];
};

type Row = {
  id: string;
  source: SourceId;
  startedAt: string;
  kind: string;
  workoutType: WorkoutType;
  name: string | null;
  durationS: number | null;
  custom: number | null;
  program: string | null;
  exerciseCount: number | null;
  volumeKg: number | null;
  output: number | null;
  excluded: number;
};

/**
 * The newest `limit` merged workouts of the connected sources, optionally of one type or one that
 * a source recorded, each marked when its kind is excluded (never left out). Reads only the merged
 * common workout records and the type stored with them, so every source appears the same way.
 */
export function workoutHistory(
  db: Database,
  connected: readonly SourceId[],
  now: Date,
  opts: { type: WorkoutType | null; source: SourceId | null; limit: number },
): WorkoutHistory {
  const w = mergedWorkouts(db, connected);
  // A source filter keeps every workout that source recorded, whichever member leads.
  const filters = [
    ['workout_type = ?', opts.type],
    [`EXISTS (SELECT 1 FROM json_each(w.members) m WHERE json_extract(m.value, '$.source') = ?)`, opts.source],
  ].filter((f): f is [string, string] => f[1] !== null);
  const where = filters.length ? `WHERE ${filters.map(([condition]) => condition).join(' AND ')}` : '';
  const params: (string | number)[] = [...w.params, ...filters.map(([, value]) => value), opts.limit + 1];
  const rows = db
    .query<Row, (string | number)[]>(
      `SELECT id, source, started_at AS startedAt, kind, workout_type AS workoutType, name,
         duration_s AS durationS, custom, program, exercise_count AS exerciseCount, volume_kg AS volumeKg, output, excluded
       FROM ${w.sql} w
       ${where}
       ORDER BY started_at DESC, id
       LIMIT ?`,
    )
    .all(...params);
  const today = localDate(now);
  const workouts = rows.slice(0, opts.limit).map((r): HistoryWorkout => {
    const day = localDate(new Date(r.startedAt));
    return {
      id: r.id,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: r.name ?? r.kind,
      kind: r.kind,
      custom: r.custom === null ? null : r.custom === 1,
      program: r.program,
      workoutType: r.workoutType,
      durationS: r.durationS,
      exerciseCount: r.exerciseCount,
      volumeKg: r.volumeKg,
      output: r.output,
      startedAt: r.startedAt,
      day,
      daysAgo: daysBetween(day, today),
      excluded: r.excluded === 1,
    };
  });
  const sources = workoutSources(db, connected).map((id) => ({ id, label: sourceLabel(id) }));
  return { workouts, more: rows.length > opts.limit, sources };
}

export type HistoryQuery =
  | { ok: true; type: WorkoutType | null; source: SourceId | null; limit: number }
  | { ok: false; error: string };

/**
 * The list's query string: `type` is one of WORKOUT_TYPES or absent (all); `pages` is how many
 * pages of HISTORY_PAGE to show, a positive whole number, 1 when absent; `source` is a source id or absent (all). The page size lives only
 * here, so the browser asks for pages and never needs to know it.
 */
export function parseHistoryQuery(q: { type?: string; source?: string; pages?: string }): HistoryQuery {
  const type = WORKOUT_TYPES.find((t) => t === q.type) ?? null;
  if (q.type && !type) return { ok: false, error: `Unknown workout type: ${q.type}` };
  const source = SOURCES.find((s) => s.id === q.source)?.id ?? null;
  if (q.source && !source) return { ok: false, error: `Unknown source: ${q.source}` };
  const pages = q.pages ? Number(q.pages) : 1;
  if (!Number.isInteger(pages) || pages < 1) return { ok: false, error: `Invalid pages: ${q.pages}` };
  return { ok: true, type, source, limit: Math.min(pages, HISTORY_MAX_PAGES) * HISTORY_PAGE };
}
