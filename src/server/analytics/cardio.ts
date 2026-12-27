import type { Database } from 'bun:sqlite';
import { addDays, localDate, weekStart } from '../db';
import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { displayName, kindLabel } from '../workout-types';
import { type MaxHeartRate, readSettings } from '../settings';
import { heartRateEffort } from './cardio-zones';
import { maxHrOn } from './muscles';
import { RANGES, rangeSince } from './ranges';
import { countedWorkouts, workoutKinds } from './workout-records';

/**
 * The person's usual range for a week: the middle half (25th to 75th percentile) of the weekly
 * sums of this many weeks just before it. A draft, to tune on real data.
 */
export const USUAL_RANGE = { weeks: 12, low: 0.25, high: 0.75 } as const;

/** The most weeks the chart shows: its longest range, 6 months. */
export const CHART_WEEKS = 26;

/** The weeks the Cardio page charts, the last being the week in progress. */
export const CARDIO_WEEKS = 12;
/** How many recent cardio workouts the Cardio page lists. */
export const RECENT_CARDIO = 20;
/** The Cardio page's range choices: the card ranges less all time. */
export const CARDIO_RANGES = RANGES.filter((r) => r.days !== null);
export type CardioRangeId = (typeof CARDIO_RANGES)[number]['id'];

export type EffortStatus = 'above' | 'within' | 'below';

export type EffortWorkout = {
  /** The merged workout's id (workout-records.ts). */
  id: string;
  source: SourceId;
  sourceLabel: string;
  name: string;
  kind: string;
  startedAt: string;
  durationS: number | null;
  avgHr: number | null;
  /** Its score (`cardioScore`): Peloton's own, else from heart rate; null when not scored, never 0. */
  effort: number | null;
};

export type EffortWeek = {
  /** Sunday, server-local. */
  start: string;
  /** Saturday, server-local. */
  end: string;
  /** The scores of the week's cardio workouts summed; 0 for a week without any. */
  effort: number;
  /** Null until USUAL_RANGE.weeks charted weeks come before this one. */
  range: { low: number; high: number } | null;
  status: EffortStatus | null;
  /** Every connected source's cardio workouts that week, oldest first. */
  workouts: EffortWorkout[];
};

export type CardioEffort = {
  /** Oldest first; the last is the latest complete week (the week in progress is not charted). Empty when nothing is scored yet. */
  weeks: EffortWeek[];
  /** No max heart rate is set and a workout has heart rate that could be scored with one. */
  needsMaxHeartRate: boolean;
};

/** A counted (merged) cardio workout, as `countedWorkouts` gives it. */
export type CardioRow = {
  id: string;
  /** The lead record's source. */
  source: SourceId;
  startedAt: string;
  name: string | null;
  kind: string;
  durationS: number | null;
  distanceM: number | null;
  avgHr: number | null;
  /** Total work in kJ, where the source reports it. */
  output: number | null;
  /** The ranked effort, and the source it came from (null when no member has one). */
  effort: number | null;
  effortSource: SourceId | null;
  /** Heart-rate samples, [seconds from start, bpm], from the heart-rate measure's top source. */
  hrSeries: [number, number][] | null;
};

/**
 * The counted cardio workouts of the connected sources, from `from` (an ISO time) on, or
 * all of them. The one selection of cardio records: the effort card and the Cardio page read it.
 */
function cardioRows(db: Database, connected: readonly SourceId[], from: string | null): CardioRow[] {
  const w = countedWorkouts(db, connected);
  return db
    .query<Omit<CardioRow, 'hrSeries'> & { hrSeries: string | null }, string[]>(
      `SELECT id, source, started_at AS startedAt, name, kind, duration_s AS durationS,
         distance_m AS distanceM, avg_hr AS avgHr, output, effort, effort_source AS effortSource,
         hr_series AS hrSeries
       FROM ${w.sql} w WHERE workout_type = 'cardio'${from === null ? '' : ' AND started_at >= ?'}`,
    )
    .all(...w.params, ...(from === null ? [] : [from]))
    .map((r) => ({ ...r, hrSeries: r.hrSeries === null ? null : (JSON.parse(r.hrSeries) as [number, number][]) }));
}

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
 * A cardio workout's score on the chart's one scale: Peloton's Strive Score where Peloton gave one
 * (no other source's effort counts, its scale would differ), else Peloton's formula on its
 * heart-rate samples (cardio-zones.ts) with the max heart rate of its day. Null without samples or
 * max heart rate: not scored, never 0.
 */
export function cardioScore(row: CardioRow, maxHeartRate: MaxHeartRate | null): number | null {
  if (row.effortSource === 'peloton' && row.effort !== null) return row.effort;
  const maxHr = maxHrOn(maxHeartRate, localDate(new Date(row.startedAt)));
  if (maxHr === null || !row.hrSeries?.length) return null;
  return heartRateEffort(row.hrSeries, row.durationS, maxHr);
}

/**
 * The chart's weeks, from counted cardio workouts, each scored by `cardioScore`. Weeks start no
 * earlier than the one holding the first scored workout, so the usual range is never dragged to
 * zero by weeks before any score; none at all without one. At most CHART_WEEKS weeks, ending with
 * the last complete week before `today`.
 */
export function weeklyEffort(rows: readonly CardioRow[], maxHeartRate: MaxHeartRate | null, today: string): EffortWeek[] {
  const scored = [...rows]
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
    .map((r) => ({ r, effort: cardioScore(r, maxHeartRate) }));
  const firstScored = scored.find((s) => s.effort !== null);
  if (!firstScored) return [];
  const fromScore = weekStart(localDate(new Date(firstScored.r.startedAt)));
  const first = fromScore > earliestWeek(today) ? fromScore : earliestWeek(today);
  const byWeek = new Map<string, EffortWorkout[]>();
  for (let w = first; w <= latestWeek(today); w = addDays(w, 7)) byWeek.set(w, []);
  for (const { r, effort } of scored) {
    byWeek.get(weekStart(localDate(new Date(r.startedAt))))?.push({
      id: r.id,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: displayName(r.name, r.kind),
      kind: r.kind,
      startedAt: r.startedAt,
      durationS: r.durationS,
      avgHr: r.avgHr,
      effort,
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
 * The Overview's cardio effort chart. Every counted cardio workout of the connected sources is
 * scored on read (`cardioScore`, the maxHeartRate setting through `maxHrOn`), so history and a
 * ranking or setting change need no sync. Null, and the card absent, when no workout is scored
 * outside the week in progress and none waits on a max heart rate; without one, the card asks for it.
 */
export function cardioEffort(db: Database, connected: readonly SourceId[], now: Date): CardioEffort | null {
  const { maxHeartRate } = readSettings(db);
  const today = localDate(now);
  // A day before the first week, so a DST shift never drops a workout; the week filter is exact.
  const fetchFrom = new Date(`${addDays(earliestWeek(today), -1)}T00:00:00`).toISOString();
  const rows = cardioRows(db, connected, fetchFrom);
  const needsMaxHeartRate =
    maxHeartRate === null && rows.some((r) => cardioScore(r, null) === null && (r.hrSeries?.length ?? 0) > 0);
  const weeks = weeklyEffort(rows, maxHeartRate, today);
  if (weeks.length === 0 && !needsMaxHeartRate) return null;
  return { weeks, needsMaxHeartRate };
}

export type CardioWeek = {
  /** Sunday, server-local. */
  start: string;
  /** Saturday, server-local. */
  end: string;
  /** The week's cardio workouts; 0 for a week without any. */
  workouts: number;
  /** Summed output (kJ) of the week's workouts that report one; null when none does. */
  output: number | null;
};

/** Time spent on one discipline (a workout kind, by `nameKey`). */
export type DisciplineTime = { key: string; label: string; durationS: number; workouts: number };

export type RecentCardio = {
  /** The merged workout's id (workout-records.ts). */
  id: string;
  source: SourceId;
  sourceLabel: string;
  name: string;
  discipline: string;
  startedAt: string;
  durationS: number | null;
  distanceM: number | null;
  avgHr: number | null;
  output: number | null;
};

export type CardioPage = {
  /** CARDIO_WEEKS weeks, Sunday first, oldest first; the last is the week holding today (in progress). */
  weeks: CardioWeek[];
  /** False when no week reports output: the chart is not drawn, never a row of zeros. */
  hasOutput: boolean;
  ranges: { id: CardioRangeId; label: string; since: string }[];
  /** Per range: time per discipline, longest first; a discipline with no known duration is left out. */
  disciplines: Record<CardioRangeId, DisciplineTime[]>;
  /** The RECENT_CARDIO newest counted cardio workouts, newest first. */
  recent: RecentCardio[];
};

const dayOf = (r: CardioRow) => localDate(new Date(r.startedAt));

/**
 * Every figure of the Cardio page from counted cardio rows. `labels` maps a kind's `nameKey` to its
 * Settings label; a kind missing from it is shown as its `kindLabel`.
 */
export function cardioFigures(rows: readonly CardioRow[], labels: ReadonlyMap<string, string>, today: string): CardioPage {
  const label = (kind: string) => labels.get(nameKey(kind)) ?? kindLabel(kind);

  const byWeek = new Map<string, CardioRow[]>();
  for (let i = CARDIO_WEEKS - 1; i >= 0; i--) byWeek.set(addDays(weekStart(today), -7 * i), []);
  for (const r of rows) byWeek.get(weekStart(dayOf(r)))?.push(r);
  const weeks = [...byWeek].map(([start, ws]): CardioWeek => {
    const outputs = ws.flatMap((w) => (w.output === null ? [] : [w.output]));
    return {
      start,
      end: addDays(start, 6),
      workouts: ws.length,
      output: outputs.length ? outputs.reduce((a, b) => a + b, 0) : null,
    };
  });

  const ranges = CARDIO_RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) ?? today }));
  const disciplines = Object.fromEntries(
    ranges.map((r) => {
      const groups = new Map<string, DisciplineTime>();
      for (const w of rows) {
        const day = dayOf(w);
        if (day < r.since || day > today) continue;
        const key = nameKey(w.kind);
        const g = groups.get(key) ?? { key, label: label(w.kind), durationS: 0, workouts: 0 };
        g.durationS += w.durationS ?? 0;
        g.workouts++;
        groups.set(key, g);
      }
      const list = [...groups.values()]
        .filter((g) => g.durationS > 0)
        .sort((a, b) => b.durationS - a.durationS || a.label.localeCompare(b.label));
      return [r.id, list];
    }),
  ) as Record<CardioRangeId, DisciplineTime[]>;

  const recent = [...rows]
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, RECENT_CARDIO)
    .map((r) => ({
      id: r.id,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: displayName(r.name, r.kind),
      discipline: label(r.kind),
      startedAt: r.startedAt,
      durationS: r.durationS,
      distanceM: r.distanceM,
      avgHr: r.avgHr,
      output: r.output,
    }));

  return { weeks, hasOutput: weeks.some((w) => w.output !== null), ranges, disciplines, recent };
}

/**
 * The Cardio page, from the counted cardio records of the connected sources. Whole history is
 * read: the recent list needs it, and one person's history is small.
 */
export function cardioPage(db: Database, connected: readonly SourceId[], now: Date): CardioPage {
  const labels = new Map(workoutKinds(db, connected).map((k) => [k.key, k.label]));
  return cardioFigures(cardioRows(db, connected, null), labels, localDate(now));
}
