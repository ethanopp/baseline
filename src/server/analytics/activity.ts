import type { Database } from 'bun:sqlite';
import { addDays, localDate, weekStart } from '../db';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import { displayName } from '../workout-types';
import { type ActivityLevel, activityLevel } from './activity-levels';
import { workoutSources } from './overview';
import { countedWorkouts } from './workout-records';

/** The heatmap shows this many weeks: the current one and the 51 full weeks before it. */
export const ACTIVITY_WEEKS = 52;

/** One counted workout as the heatmap reads it; a session two sources recorded is one. */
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
  /** Every day from the Sunday 51 weeks before this week's to today, oldest first. */
  days: ActivityDay[];
  /**
   * Workouts this week (from Sunday), this calendar month and this calendar year, to today;
   * `bySource` splits them per source (a merged workout's lead source), in SOURCES order, when this
   * year's workouts come from two or more sources, and is empty otherwise.
   */
  counts: {
    week: number;
    month: number;
    year: number;
    bySource: { source: { id: string; label: string }; week: number; month: number; year: number }[];
  };
};

/** Server-local YYYY-MM-DD dates: today, the Sunday starting this week, the grid's first day and 1 January. */
function bounds(now: Date) {
  const today = localDate(now);
  const week = weekStart(today);
  const start = addDays(week, -7 * (ACTIVITY_WEEKS - 1));
  return { today, week, start, yearStart: `${now.getFullYear()}-01-01` };
}

/**
 * The trailing 52 weeks of training: each server-local day's minutes (the records' `durationS`,
 * the same figure the KPI bar's training time sums) and shading level, with its workouts, and how
 * many workouts fall in this week, month and year. Every workout given is counted as it is.
 */
export function activityYear(workouts: readonly ActivityWorkout[], now: Date): ActivityYear {
  const { today, week, start, yearStart } = bounds(now);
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
      workouts: ws.map((w) => ({
        source: { id: w.source, label: sourceLabel(w.source) },
        label: displayName(w.name, w.kind),
        startedAt: w.startedAt,
        minutes: Math.round((w.durationS ?? 0) / 60),
      })),
    });
  }

  const monthStart = localDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const countsOf = (counted: (w: ActivityWorkout) => boolean) => {
    const countFrom = (from: string) => {
      let n = 0;
      for (const [day, ws] of byDay) if (day >= from) n += ws.filter(counted).length;
      return n;
    };
    return { week: countFrom(week), month: countFrom(monthStart), year: countFrom(yearStart) };
  };
  const rank = (id: string) => {
    const i = SOURCES.findIndex((s) => s.id === id);
    return i === -1 ? SOURCES.length : i;
  };
  const sources = [...new Set([...byDay.values()].flat().map((w) => w.source))]
    .sort((a, b) => rank(a) - rank(b))
    .map((id) => ({ source: { id, label: sourceLabel(id) }, ...countsOf((w) => w.source === id) }))
    .filter((s) => s.year > 0);
  return { days, counts: { ...countsOf(() => true), bySource: sources.length >= 2 ? sources : [] } };
}

/** The heatmap from the connected sources' counted workouts; null when none of them records workouts. */
export function activity(db: Database, connected: readonly SourceId[], now: Date): ActivityYear | null {
  if (workoutSources(db, connected).length === 0) return null;
  const { start, yearStart } = bounds(now);
  const first = start < yearStart ? start : yearStart;
  // A day early, so a DST shift never drops a row; activityYear's day filter is exact.
  // A date-time with no zone parses as server-local time.
  const fetchFrom = new Date(`${addDays(first, -1)}T00:00`).toISOString();
  const w = countedWorkouts(db, connected);
  const rows = db
    .query<ActivityWorkout, string[]>(
      `SELECT source, started_at AS startedAt, duration_s AS durationS, name, kind FROM ${w.sql} w
       WHERE started_at >= ?`,
    )
    .all(...w.params, fetchFrom);
  return activityYear(rows, now);
}
