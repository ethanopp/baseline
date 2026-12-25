import type { Database } from 'bun:sqlite';
import { addDays, localDate, weekStart } from '../db';
import { SOURCES, type SourceId } from '../sources';
import { reportingSources } from './measures';
import { countedWorkouts } from './workout-records';

/**
 * The person's usual range for a week: the middle half (25th to 75th percentile) of the weekly
 * sums of this many weeks just before it. A draft, to tune on real data.
 */
export const USUAL_RANGE = { weeks: 12, low: 0.25, high: 0.75 } as const;

/** The most weeks the chart shows: its longest range, 6 months. */
export const CHART_WEEKS = 26;

export type EffortStatus = 'above' | 'within' | 'below';

export type EffortWorkout = {
  /** `${source}:${vendorId}`, unique across sources. */
  id: string;
  source: SourceId;
  sourceLabel: string;
  name: string;
  kind: string;
  startedAt: string;
  durationS: number | null;
  avgHr: number | null;
  /** Only the chart source's effort; a workout from another source has none, so scales never mix. */
  effort: number | null;
};

export type EffortWeek = {
  /** Sunday, server-local. */
  start: string;
  /** Saturday, server-local. */
  end: string;
  /** The chart source's effort summed over the week's cardio workouts; 0 for a week without any. */
  effort: number;
  /** Null until USUAL_RANGE.weeks weeks of the chart source come before this one. */
  range: { low: number; high: number } | null;
  status: EffortStatus | null;
  /** Every connected source's cardio workouts that week, oldest first. */
  workouts: EffortWorkout[];
};

export type CardioEffort = {
  /** The one source every week's effort comes from. */
  source: { id: SourceId; label: string };
  /** Whether to name the source: two or more connected sources report effort. */
  named: boolean;
  /** Oldest first; the last is the latest complete week (the week in progress is not charted). */
  weeks: EffortWeek[];
};

/** A cardio workout record as stored in the common workout table. */
export type CardioRow = {
  source: SourceId;
  vendorId: string;
  startedAt: string;
  name: string | null;
  kind: string;
  durationS: number | null;
  avgHr: number | null;
  effort: number | null;
};

const sourceLabel = (id: SourceId) => SOURCES.find((s) => s.id === id)?.label ?? id;

/** The value at fraction `p` of sorted values, interpolating between neighbours (position (n-1)·p). */
function percentile(sorted: number[], p: number): number {
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const a = sorted[lo] ?? 0;
  const b = sorted[Math.ceil(pos)] ?? a;
  return a + (b - a) * (pos - lo);
}

/** The usual range from the weekly sums before a week; none unless there are exactly USUAL_RANGE.weeks. */
export function usualRange(previous: readonly number[]): { low: number; high: number } | null {
  if (previous.length !== USUAL_RANGE.weeks) return null;
  const sorted = [...previous].sort((a, b) => a - b);
  return { low: percentile(sorted, USUAL_RANGE.low), high: percentile(sorted, USUAL_RANGE.high) };
}

/** Where a week falls against its usual range; a value on a boundary is within. */
export function statusOf(value: number, range: { low: number; high: number } | null): EffortStatus | null {
  if (!range) return null;
  if (value > range.high) return 'above';
  if (value < range.low) return 'below';
  return 'within';
}

/**
 * The latest week the chart shows: the last complete one. The week still in progress is never
 * charted, because a partial sum against full weeks would read as "below" for most of every week.
 */
const latestWeek = (today: string) => addDays(weekStart(today), -7);

/** The first week fetched: enough before the chart for the oldest shown week's usual range. */
const earliestWeek = (today: string) => addDays(latestWeek(today), -7 * (CHART_WEEKS - 1 + USUAL_RANGE.weeks));

/**
 * The chart's weeks, from cardio workout rows of connected sources. Each week sums the `chart`
 * source's effort; other sources' workouts are listed without an effort. Weeks start no earlier
 * than the one holding `firstEffortDay` (the chart source's first stored effort), so a new source
 * never drags the usual range to zero. At most CHART_WEEKS weeks, ending with the last complete
 * week before `today`.
 */
export function weeklyEffort(
  rows: readonly CardioRow[],
  chart: SourceId,
  today: string,
  firstEffortDay: string,
): EffortWeek[] {
  const fromEffort = weekStart(firstEffortDay);
  const first = fromEffort > earliestWeek(today) ? fromEffort : earliestWeek(today);
  const byWeek = new Map<string, EffortWorkout[]>();
  for (let w = first; w <= latestWeek(today); w = addDays(w, 7)) byWeek.set(w, []);
  for (const r of [...rows].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))) {
    byWeek.get(weekStart(localDate(new Date(r.startedAt))))?.push({
      id: `${r.source}:${r.vendorId}`,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: r.name ?? r.kind,
      kind: r.kind,
      startedAt: r.startedAt,
      durationS: r.durationS,
      avgHr: r.avgHr,
      effort: r.source === chart ? r.effort : null,
    });
  }
  const weeks: EffortWeek[] = [];
  const sums: number[] = [];
  for (const [start, workouts] of byWeek) {
    const effort = workouts.reduce((total, w) => total + (w.effort ?? 0), 0);
    const range = usualRange(sums.slice(-USUAL_RANGE.weeks));
    weeks.push({ start, end: addDays(start, 6), effort, range, status: statusOf(effort, range), workouts });
    sums.push(effort);
  }
  return weeks.slice(-CHART_WEEKS);
}

/**
 * The Overview's cardio effort chart, or null when no connected source reports effort, or its
 * first effort falls in the week still in progress (the card is then absent). The chart source is the best-ranked connected source with stored effort, read
 * through the measure resolver on every call, so a ranking change needs no re-sync.
 */
export function cardioEffort(db: Database, connected: readonly SourceId[], now: Date): CardioEffort | null {
  const sources = reportingSources(db, 'effort', connected);
  const chart = sources[0];
  if (!chart) return null;
  const today = localDate(now);
  const w = countedWorkouts(db, connected);
  const first = db
    .query<{ at: string | null }, string[]>(
      `SELECT MIN(started_at) AS at FROM ${w.sql} w WHERE source = ? AND effort IS NOT NULL`,
    )
    .get(...w.params, chart)?.at;
  // A day before the first week, so a DST shift never drops a workout; the week filter is exact.
  const fetchFrom = new Date(`${addDays(earliestWeek(today), -1)}T00:00:00`).toISOString();
  const rows = db
    .query<CardioRow, string[]>(
      `SELECT source, vendor_id AS vendorId, started_at AS startedAt, name, kind, duration_s AS durationS,
         avg_hr AS avgHr, effort
       FROM ${w.sql} w WHERE workout_type = 'cardio' AND started_at >= ?`,
    )
    .all(...w.params, fetchFrom);
  const weeks = weeklyEffort(rows, chart, today, first ? localDate(new Date(first)) : today);
  if (weeks.length === 0) return null;
  return { source: { id: chart, label: sourceLabel(chart) }, named: sources.length >= 2, weeks };
}
