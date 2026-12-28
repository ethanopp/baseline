import type { Database } from 'bun:sqlite';
import { addDays, localDate, weekStart } from '../db';
import type { SourceId } from '../sources';
import { displayName } from '../workout-types';
import { type ActivityLevel, activityLevel } from './activity-levels';
import { workoutSources } from './overview';
import { countedWorkouts } from './workout-records';
import { opensSheet } from './workouts';

/** The heatmap shows this many weeks: the current one and the 51 full weeks before it. */
export const ACTIVITY_WEEKS = 52;

/** One counted workout as the heatmap reads it; a session two sources recorded is one. */
export type ActivityWorkout = {
  /** The merged workout's id, the one its sheet is opened by. */
  id: string;
  startedAt: string;
  durationS: number | null;
  name: string | null;
  kind: string;
  /** It has a sheet (`opensSheet`). */
  opens: boolean;
};

export type ActivityDay = {
  /** Server-local day, YYYY-MM-DD. */
  day: string;
  /** Training minutes that day, summed over its workouts then rounded. */
  minutes: number;
  level: ActivityLevel;
  /** That day's workouts, earliest first: each one's merged id, name, and whether it has a sheet. */
  workouts: { id: string; label: string; startedAt: string; opens: boolean }[];
};

export type ActivityYear = {
  /** Every day from the Sunday 51 weeks before this week's to today, oldest first. */
  days: ActivityDay[];
};

/** Server-local YYYY-MM-DD dates: today and the grid's first day. */
function bounds(now: Date) {
  const today = localDate(now);
  const start = addDays(weekStart(today), -7 * (ACTIVITY_WEEKS - 1));
  return { today, start };
}

/**
 * The trailing 52 weeks of training: each server-local day's minutes (the records' `durationS`,
 * the same figure the KPI bar's training time sums) and shading level, with its workouts. Every
 * workout given is counted as it is.
 */
export function activityYear(workouts: readonly ActivityWorkout[], now: Date): ActivityYear {
  const { today, start } = bounds(now);
  const byDay = new Map<string, ActivityWorkout[]>();
  for (const w of workouts) {
    const day = localDate(new Date(w.startedAt));
    if (day <= today) byDay.set(day, [...(byDay.get(day) ?? []), w]);
  }

  const days: ActivityDay[] = [];
  // Built by calendar day, never by adding 24 h, so a DST change cannot skip or repeat a day.
  for (let day = start; day <= today; day = addDays(day, 1)) {
    const ws = [...(byDay.get(day) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const minutes = Math.round(ws.reduce((m, w) => m + (w.durationS ?? 0) / 60, 0));
    days.push({
      day,
      minutes,
      level: activityLevel(minutes),
      workouts: ws.map((w) => ({ id: w.id, label: displayName(w.name, w.kind), startedAt: w.startedAt, opens: w.opens })),
    });
  }

  return { days };
}

/** The heatmap from the connected sources' counted workouts; null when none of them records workouts. */
export function activity(db: Database, connected: readonly SourceId[], now: Date): ActivityYear | null {
  if (workoutSources(db, connected).length === 0) return null;
  const { start } = bounds(now);
  // A day early, so a DST shift never drops a row; activityYear's day filter is exact.
  // A date-time with no zone parses as server-local time.
  const fetchFrom = new Date(`${addDays(start, -1)}T00:00`).toISOString();
  const w = countedWorkouts(db, connected);
  const opens = opensSheet(db, connected);
  const rows = db
    .query<Omit<ActivityWorkout, 'opens'>, string[]>(
      `SELECT id, started_at AS startedAt, duration_s AS durationS, name, kind FROM ${w.sql} w
       WHERE started_at >= ?`,
    )
    .all(...w.params, fetchFrom);
  return activityYear(
    rows.map((r) => ({ ...r, opens: opens(r.id) })),
    now,
  );
}
