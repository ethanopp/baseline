import type { Database } from 'bun:sqlite';
import { daysBetween, localDate } from '../db';
import { type SourceId, sourceLabel } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { connectedWorkouts } from './workout-records';

/** How many workouts the list shows first, and how many more each "Show more" adds. */
export const HISTORY_PAGE = 20;
/** The most pages one request may ask for (1000 workouts). */
export const HISTORY_MAX_PAGES = 50;

/** One row of Workout History, from the common workout record. A field the source lacks is null. */
export type HistoryWorkout = {
  /** `${source}:${vendorId}`, unique across sources. */
  id: string;
  source: SourceId;
  sourceLabel: string;
  /** The workout's name, else the source's activity name. */
  name: string;
  custom: boolean | null;
  program: string | null;
  workoutType: WorkoutType;
  durationS: number | null;
  exerciseCount: number | null;
  /** Total volume lifted, in kg; the screen converts it to the person's units. */
  volumeKg: number | null;
  startedAt: string;
  /** The server-local date the workout started. */
  day: string;
  /** Calendar days from `day` to today; 0 is today. */
  daysAgo: number;
  /** Its kind is unticked in Settings, so no figure counts it; it is still listed. */
  excluded: boolean;
};

/** Newest first; `more` says older workouts exist beyond these. */
export type WorkoutHistory = { workouts: HistoryWorkout[]; more: boolean };

type Row = {
  source: SourceId;
  vendorId: string;
  startedAt: string;
  kind: string;
  workoutType: WorkoutType;
  name: string | null;
  durationS: number | null;
  custom: number | null;
  program: string | null;
  exerciseCount: number | null;
  volumeKg: number | null;
  excluded: number;
};

/**
 * The newest `limit` workouts of the connected sources, optionally of one type, each marked when
 * its kind is excluded (never left out). Reads only the common workout records and the type
 * stored with them, so every source appears the same way.
 */
export function workoutHistory(
  db: Database,
  connected: readonly SourceId[],
  now: Date,
  opts: { type: WorkoutType | null; limit: number },
): WorkoutHistory {
  const w = connectedWorkouts(db, connected);
  const params: (string | number)[] = [...w.params];
  if (opts.type) params.push(opts.type);
  params.push(opts.limit + 1);
  const rows = db
    .query<Row, (string | number)[]>(
      `SELECT source, vendor_id AS vendorId, started_at AS startedAt, kind, workout_type AS workoutType, name,
         duration_s AS durationS, custom, program, exercise_count AS exerciseCount, volume_kg AS volumeKg, excluded
       FROM ${w.sql} w
       ${opts.type ? 'WHERE workout_type = ?' : ''}
       ORDER BY started_at DESC, source, vendor_id
       LIMIT ?`,
    )
    .all(...params);
  const today = localDate(now);
  const workouts = rows.slice(0, opts.limit).map((r): HistoryWorkout => {
    const day = localDate(new Date(r.startedAt));
    return {
      id: `${r.source}:${r.vendorId}`,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: r.name ?? r.kind,
      custom: r.custom === null ? null : r.custom === 1,
      program: r.program,
      workoutType: r.workoutType,
      durationS: r.durationS,
      exerciseCount: r.exerciseCount,
      volumeKg: r.volumeKg,
      startedAt: r.startedAt,
      day,
      daysAgo: daysBetween(day, today),
      excluded: r.excluded === 1,
    };
  });
  return { workouts, more: rows.length > opts.limit };
}

export type HistoryQuery = { ok: true; type: WorkoutType | null; limit: number } | { ok: false; error: string };

/**
 * The list's query string: `type` is one of WORKOUT_TYPES or absent (all); `pages` is how many
 * pages of HISTORY_PAGE to show, a positive whole number, 1 when absent. The page size lives only
 * here, so the browser asks for pages and never needs to know it.
 */
export function parseHistoryQuery(q: { type?: string; pages?: string }): HistoryQuery {
  const type = WORKOUT_TYPES.find((t) => t === q.type) ?? null;
  if (q.type && !type) return { ok: false, error: `Unknown workout type: ${q.type}` };
  const pages = q.pages ? Number(q.pages) : 1;
  if (!Number.isInteger(pages) || pages < 1) return { ok: false, error: `Invalid pages: ${q.pages}` };
  return { ok: true, type, limit: Math.min(pages, HISTORY_MAX_PAGES) * HISTORY_PAGE };
}
