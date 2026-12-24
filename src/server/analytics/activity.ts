import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { type SourceId, sourceLabel } from '../sources';
import { type ActivityLevel, activityLevel } from './activity-levels';
import { workoutSources } from './overview';

/** The heatmap shows this many weeks: the current one and the 51 full weeks before it. */
export const ACTIVITY_WEEKS = 52;

/**
 * One workout as the heatmap reads it. A plain record, so merged workouts (Phase 6) can be passed
 * in place of the raw common records without changing anything here.
 */
export type ActivityWorkout = {
  source: string;
  startedAt: string;
  durationS: number | null;
  name: string | null;
  kind: string;
};

export type ActivityDay = {
  /** Server-local day, YYYY-MM-DD. */
  day: string;
  /** Training minutes that day, summed over its workouts then rounded. */
  minutes: number;
  level: ActivityLevel;
  /** That day's workouts in time order. */
  workouts: { source: { id: string; label: string }; label: string; startedAt: string; minutes: number }[];
};

export type ActivityYear = {
  /** Every day from a Monday 51 weeks before this week's to today, oldest first. */
  days: ActivityDay[];
  /** Workout records this week (from Monday), this calendar month and this calendar year, to today. */
  counts: { week: number; month: number; year: number };
};

/** Local midnight of the Monday on or before `now`, then the grid's first day. */
function bounds(now: Date) {
  const sinceMonday = (now.getDay() + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - sinceMonday);
  const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (ACTIVITY_WEEKS - 1));
  return { monday, start, yearStart: new Date(now.getFullYear(), 0, 1) };
}

/**
 * The trailing 52 weeks of training: each server-local day's minutes (the records' `durationS`,
 * the same figure the KPI bar's training time sums) and shading level, with its workouts, and how
 * many workouts fall in this week, month and year. Every record given is counted as it is.
 */
export function activityYear(workouts: readonly ActivityWorkout[], now: Date): ActivityYear {
  const { monday, start, yearStart } = bounds(now);
  const today = localDate(now);
  const byDay = new Map<string, ActivityWorkout[]>();
  for (const w of workouts) {
    const day = localDate(new Date(w.startedAt));
    if (day <= today) byDay.set(day, [...(byDay.get(day) ?? []), w]);
  }

  const days: ActivityDay[] = [];
  // Built by calendar day, never by adding 24 h, so a DST change cannot skip or repeat a day.
  for (let i = 0; ; i++) {
    const day = localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    if (day > today) break;
    const ws = [...(byDay.get(day) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const minutes = Math.round(ws.reduce((m, w) => m + (w.durationS ?? 0) / 60, 0));
    days.push({
      day,
      minutes,
      level: activityLevel(minutes),
      workouts: ws.map((w) => ({
        source: { id: w.source, label: sourceLabel(w.source) },
        label: w.name ?? w.kind,
        startedAt: w.startedAt,
        minutes: Math.round((w.durationS ?? 0) / 60),
      })),
    });
  }

  const countFrom = (first: Date) => {
    const from = localDate(first);
    let n = 0;
    for (const [day, ws] of byDay) if (day >= from) n += ws.length;
    return n;
  };
  return {
    days,
    counts: {
      week: countFrom(monday),
      month: countFrom(new Date(now.getFullYear(), now.getMonth(), 1)),
      year: countFrom(yearStart),
    },
  };
}

/** The heatmap from every connected source's workout records; null when none of them records workouts. */
export function activity(db: Database, connected: readonly SourceId[], now: Date): ActivityYear | null {
  if (workoutSources(db, connected).length === 0) return null;
  const { start, yearStart } = bounds(now);
  const first = start < yearStart ? start : yearStart;
  // A day early, so a DST shift never drops a row; activityYear's day filter is exact.
  const fetchFrom = new Date(first.getFullYear(), first.getMonth(), first.getDate() - 1).toISOString();
  const isConnected = (source: string) => (connected as readonly string[]).includes(source);
  const rows = db
    .query<ActivityWorkout, [string]>(
      `SELECT source, started_at AS startedAt, duration_s AS durationS, name, kind FROM workout_summaries
       WHERE started_at >= ?`,
    )
    .all(fetchFrom)
    .filter((r) => isConnected(r.source));
  return activityYear(rows, now);
}
