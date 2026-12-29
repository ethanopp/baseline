import type { Database } from 'bun:sqlite';
import { addDays, daysBetween, localDate, weekStart } from '../db';
import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { CARDIO_FAMILIES, type CardioFamily, cardioFamily, displayName, kindLabel } from '../workout-types';
import type { MaxHeartRate } from '../settings';
import { EFFORT_TYPES, type Effort, type EffortContext, type EffortType, effortContext, withSamples, workoutEffort } from './cardio-effort';
import { CARDIO_ZONES, timeInZones } from './cardio-zones';
import {
  type ChangeTone,
  type DailyMeasureId,
  type DailyValue,
  MEASURES,
  overridesIn,
  reportingSources,
  resolvedDailyValues,
  toneOf,
} from './measures';
import { maxHrOn } from './muscles';
import {
  type Agg,
  type KpiTile,
  type KpiUnit,
  kpiTile,
  last30Windows,
  measureFigure,
  percentChange,
  type Reading,
  workoutFigure,
} from './overview';
import { RANGES, type Range, rangeSince } from './ranges';
import { changeOver } from './strength';
import { countedWorkouts, workoutKinds } from './workout-records';
import { opensSheet } from './workouts';

/**
 * The person's usual range for a week: the middle half (25th to 75th percentile) of the weekly
 * sums of this many weeks just before it. A draft, to tune on real data.
 */
export const USUAL_RANGE = { weeks: 12, low: 0.25, high: 0.75 } as const;

/** The most weeks the chart shows: its longest range, 6 months. */
export const CHART_WEEKS = 26;

/** The Cardio page's range choices: the card ranges less all time. A draft, to tune on real data. */
export const CARDIO_RANGES = RANGES.filter((r): r is Extract<Range, { days: number }> => r.days !== null);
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
  workoutType: EffortType;
  durationS: number | null;
  avgHr: number | null;
  /** Its score (`workoutEffort` in cardio-effort.ts); null when not scored. */
  effort: number | null;
  /** The score was estimated from the workout's length, not its heart rate ("Est."). */
  estimated: boolean;
};

export type EffortWeek = {
  /** Sunday, server-local. */
  start: string;
  /** Saturday, server-local. */
  end: string;
  /** The scores of the week's cardio and strength workouts summed; 0 for a week without any. */
  effort: number;
  /** Null until USUAL_RANGE.weeks charted weeks come before this one. */
  range: { low: number; high: number } | null;
  /** Null without a range, and while the week is in progress. */
  status: EffortStatus | null;
  /** The week holding today, server-local: its effort is a sum so far, and it has no status until it ends. */
  inProgress: boolean;
  /** Every connected source's cardio and strength workouts that week, oldest first. */
  workouts: EffortWorkout[];
};

export type CardioEffort = {
  /** Oldest first; the last is the week in progress. Empty when nothing is scored yet. */
  weeks: EffortWeek[];
  /** No max heart rate is set and a cardio workout has heart rate that could be scored with one. */
  needsMaxHeartRate: boolean;
};

/** A counted (merged) cardio or strength workout, as `countedWorkouts` gives it. */
export type CardioRow = {
  id: string;
  /** The lead record's source. */
  source: SourceId;
  startedAt: string;
  endedAt: string;
  workoutType: EffortType;
  name: string | null;
  kind: string;
  durationS: number | null;
  distanceM: number | null;
  avgHr: number | null;
  /** Total work in kJ, where the source reports it. */
  output: number | null;
  /**
   * Heart-rate samples, [seconds from start, bpm], from the heart-rate measure's top source; a
   * workout without any of its own takes the all-day samples over its time (`withSamples`).
   */
  hrSeries: [number, number][] | null;
};

/**
 * The counted workouts of `types` of the connected sources, from `from` (an ISO time) on, each with
 * the all-day samples over its time when it has none of its own (`withSamples`). The one selection
 * of cardio and strength records: the Overview's effort card and the Cardio page (every figure of it
 * but the body measures) read it.
 */
function cardioRows(
  db: Database,
  connected: readonly SourceId[],
  ctx: EffortContext,
  from: string,
  types: readonly EffortType[],
): CardioRow[] {
  const w = countedWorkouts(db, connected);
  return db
    .query<Omit<CardioRow, 'hrSeries'> & { hrSeries: string | null }, string[]>(
      `SELECT id, source, started_at AS startedAt, ended_at AS endedAt, workout_type AS workoutType, name, kind,
         duration_s AS durationS, distance_m AS distanceM, avg_hr AS avgHr, output, hr_series AS hrSeries
       FROM ${w.sql} w WHERE workout_type IN (${types.map(() => '?').join(', ')}) AND started_at >= ?`,
    )
    .all(...w.params, ...types, from)
    .map((r) => withSamples({ ...r, hrSeries: r.hrSeries === null ? null : (JSON.parse(r.hrSeries) as [number, number][]) }, ctx));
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

/** The first week fetched: enough before the chart for the oldest shown week's usual range. */
const earliestWeek = (today: string) => addDays(weekStart(today), -7 * (CHART_WEEKS - 1 + USUAL_RANGE.weeks));

/** A counted workout with its score (`workoutEffort`). */
export type ScoredRow = { row: CardioRow; effort: Effort | null };

/**
 * The chart's weeks, from scored counted workouts. Weeks start no earlier than the one holding the
 * first scored workout, so the usual range is never dragged to zero by weeks before any score; none
 * at all without one. At most CHART_WEEKS weeks, ending with the week holding `today`,
 * which has no status: a partial sum against full weeks would read as "below" for most of every week.
 */
export function weeklyEffort(rows: readonly ScoredRow[], today: string): EffortWeek[] {
  const scored = [...rows].sort((a, b) => Date.parse(a.row.startedAt) - Date.parse(b.row.startedAt));
  const firstScored = scored.find((s) => s.effort !== null);
  if (!firstScored) return [];
  const fromScore = weekStart(localDate(new Date(firstScored.row.startedAt)));
  const first = fromScore > earliestWeek(today) ? fromScore : earliestWeek(today);
  const current = weekStart(today);
  const byWeek = new Map<string, EffortWorkout[]>();
  for (let w = first; w <= current; w = addDays(w, 7)) byWeek.set(w, []);
  for (const { row: r, effort } of scored) {
    byWeek.get(weekStart(localDate(new Date(r.startedAt))))?.push({
      id: r.id,
      source: r.source,
      sourceLabel: sourceLabel(r.source),
      name: displayName(r.name, r.kind),
      kind: r.kind,
      startedAt: r.startedAt,
      workoutType: r.workoutType,
      durationS: r.durationS,
      avgHr: r.avgHr,
      effort: effort?.value ?? null,
      estimated: effort?.estimated ?? false,
    });
  }
  const weeks: EffortWeek[] = [];
  const sums: number[] = [];
  for (const [start, workouts] of byWeek) {
    const effort = workouts.reduce((total, w) => total + (w.effort ?? 0), 0);
    const range = usualRange(sums.slice(-USUAL_RANGE.weeks));
    const inProgress = start === current;
    const status = inProgress ? null : statusOf(effort, range);
    weeks.push({ start, end: addDays(start, 6), effort, range, status, inProgress, workouts });
    sums.push(effort);
  }
  return weeks.slice(-CHART_WEEKS);
}

/**
 * The first instant the effort chart reads: a day before its first week, so a DST shift never
 * drops a workout; the week filter is exact.
 */
const effortSince = (today: string) => new Date(`${addDays(earliestWeek(today), -1)}T00:00:00`).toISOString();

/**
 * The weekly effort chart from counted cardio and strength rows, of which it keeps those from
 * `effortSince`. Every workout is scored on read (`workoutEffort`), so history and a ranking or
 * setting change need no sync. Null, and the card absent, when no workout is scored and none
 * waits on a max heart rate; without one, the card asks for it.
 */
export function effortOf(rows: readonly CardioRow[], ctx: EffortContext, today: string): CardioEffort | null {
  const since = effortSince(today);
  const recent = rows.filter((r) => r.startedAt >= since);
  const needsMaxHeartRate = ctx.maxHeartRate === null && recent.some((r) => r.workoutType === 'cardio' && (r.hrSeries?.length ?? 0) > 0);
  const weeks = weeklyEffort(
    recent.map((row) => ({ row, effort: workoutEffort(row, ctx) })),
    today,
  );
  if (weeks.length === 0 && !needsMaxHeartRate) return null;
  return { weeks, needsMaxHeartRate };
}

/** The Overview's cardio effort chart (`effortOf`), over every cardio and strength workout: never filtered. */
export function cardioEffort(db: Database, connected: readonly SourceId[], now: Date): CardioEffort | null {
  const today = localDate(now);
  const ctx = effortContext(db, connected);
  return effortOf(cardioRows(db, connected, ctx, effortSince(today), EFFORT_TYPES), ctx, today);
}

/** Days per point of a fitness line, counted from the range's first day. A draft, to tune on real data. */
export const FITNESS_STEP_DAYS = 7;
/** Qualifying workouts a type needs in a range before it gets a line. A draft, to tune on real data. */
export const FITNESS_MIN_WORKOUTS = 3;
/** The fitness chart's metrics, in switch order; the first is the default. */
export const FITNESS_METRICS = [
  { id: 'perBeat', label: 'Per heartbeat' },
  { id: 'output', label: 'Output' },
  { id: 'pace', label: 'Pace' },
] as const;
export type FitnessMetricId = (typeof FITNESS_METRICS)[number]['id'];

/**
 * Values no person can produce. A workout past one has no value for the metrics that use it, so it
 * never becomes a best or moves a trend line. Drafts, to tune on real data.
 * - `maxWatts`: the highest average power (output over duration); output without a duration is kept.
 * - `maxSpeedMps`: the highest average speed (distance over duration), in metres per second.
 * - `heartRate`: the average heart rate range, in bpm, that output per heartbeat accepts.
 */
export const PLAUSIBLE = { maxWatts: 600, maxSpeedMps: 20, heartRate: { min: 30, max: 230 } } as const;

/**
 * A workout's value for a fitness metric, or null when it lacks what the metric needs: output per
 * heartbeat (kJ per bpm), output (kJ), or pace (seconds per metre, lower is faster). A zero or a
 * physically impossible value counts as missing (`PLAUSIBLE`). The one rule for which workouts a
 * fitness line, a best or a trend counts, and so the one guard against a bad source value.
 */
export function metricValue(r: CardioRow, m: FitnessMetricId): number | null {
  const has = (n: number | null): n is number => n !== null && n > 0;
  // Output is kJ, so kJ × 1000 over seconds is watts.
  const output = has(r.output) && !(has(r.durationS) && (r.output * 1000) / r.durationS > PLAUSIBLE.maxWatts) ? r.output : null;
  if (m === 'output') return output;
  if (m === 'perBeat') {
    const hr = has(r.avgHr) && r.avgHr >= PLAUSIBLE.heartRate.min && r.avgHr <= PLAUSIBLE.heartRate.max ? r.avgHr : null;
    return output !== null && hr !== null ? output / hr : null;
  }
  if (!has(r.distanceM) || !has(r.durationS) || r.distanceM / r.durationS > PLAUSIBLE.maxSpeedMps) return null;
  return r.durationS / r.distanceM;
}

export type FitnessLine = {
  /** The type's `nameKey`. */
  key: string;
  /**
   * Oldest first; one point per FITNESS_STEP_DAYS step that has a qualifying workout. `day` is the
   * step's first day; `value` is the step's mean as whole percent change from the line's first
   * step (`percentChange`), so the first is 0.
   */
  points: { day: string; value: number }[];
  /** Qualifying workouts behind the line. */
  workouts: number;
};

/** The fitness trend's part of the Cardio page (`cardioFigures`). */
export type FitnessTrend = {
  ranges: { id: CardioRangeId; label: string; since: string }[];
  /**
   * Every type with a line in some range and metric, most qualifying workouts first (over the
   * longest range, its best metric), then by label. Lines are coloured by this order, so a type
   * keeps its colour across switches.
   */
  types: { key: string; label: string }[];
  /** Per range, per metric: the lines, in `types` order; empty when no type has FITNESS_MIN_WORKOUTS. */
  lines: Record<CardioRangeId, Record<FitnessMetricId, FitnessLine[]>>;
};

/** The Heart rate zones card's figure (`heartRateZones`). */
export type HeartRateZones = {
  /** The window's first day (RANGES' 30 days); today is its last. */
  since: string;
  /** Seconds in each CARDIO_ZONES entry, in its order, with its lower bound; null when no max heart rate is set. */
  zones: { from: number; seconds: number }[] | null;
  /** Workout time no heart-rate sample covers: a workout without samples, and what samples leave uncovered. */
  noHeartRateS: number;
  /** Every counted second: the zones' seconds plus noHeartRateS. */
  totalS: number;
};

/** A cardio family the page can be narrowed to, and its label. */
export type CardioType = { key: CardioFamily; label: string };

/**
 * The Cardio page, narrowed to `filter.type` (null: every type): its fitness trend, weekly effort,
 * repeated workouts, heart rate zones and last 30 days' workout figures. `last30.body` is the body
 * measures' figures, which a type never narrows.
 */
export type CardioPage = FitnessTrend & {
  workouts: RepeatedWorkout[];
  heartRateZones: HeartRateZones;
  effort: CardioEffort | null;
  last30: { workouts: KpiTile[]; body: KpiTile[] };
  /** The families with data, in CARDIO_FAMILIES order, and the one applied. */
  filter: { types: CardioType[]; type: CardioFamily | null };
};

const dayOf = (r: CardioRow) => localDate(new Date(r.startedAt));
/** A type's on-screen label: its Settings label (`labels`, by `nameKey`), else its `kindLabel`. */
const typeLabel = (kind: string, labels: ReadonlyMap<string, string>) => labels.get(nameKey(kind)) ?? kindLabel(kind);
const mean = (vs: number[]) => vs.reduce((a, b) => a + b, 0) / vs.length;

/**
 * The rows of one cardio family (`cardioFamily` of the kind: Run, Walk or Bike); null keeps every
 * row. The one place the Cardio page's filter narrows rows.
 */
export function ofType(rows: readonly CardioRow[], type: CardioFamily | null): readonly CardioRow[] {
  return type === null ? rows : rows.filter((r) => cardioFamily(r.kind) === type);
}

/** The families (CARDIO_FAMILIES, in its order) the rows hold: what the filter offers besides All. */
export function cardioTypes(rows: readonly CardioRow[]): CardioType[] {
  const held = new Set(rows.map((r) => cardioFamily(r.kind)));
  return CARDIO_FAMILIES.filter((f) => held.has(f.id)).map((f) => ({ key: f.id, label: f.label }));
}

/**
 * The strip's workout figures, in display order: each read from a counted cardio row (null when
 * the row has none) and aggregated over the last 30 days against the 30 before, as the Overview's
 * Last 30 days. Output goes through `metricValue`, so an impossible output is left out.
 */
export const CARDIO_LAST30 = [
  { id: 'time', label: 'Time', unit: 'seconds', agg: 'sum', tone: 'normal', read: (r) => r.durationS },
  { id: 'workouts', label: 'Workouts', unit: 'count', agg: 'count', tone: 'normal', read: () => 1 },
  { id: 'distance', label: 'Distance', unit: 'metres', agg: 'sum', tone: 'normal', read: (r) => (r.distanceM ?? 0) > 0 ? r.distanceM : null },
  { id: 'output', label: 'Output', unit: 'kj', agg: 'sum', tone: 'normal', read: (r) => metricValue(r, 'output') },
  { id: 'avgHr', label: 'Avg heart rate', unit: 'bpm', agg: 'mean', tone: 'neutral', read: (r) => (r.avgHr ?? 0) > 0 ? r.avgHr : null },
] as const satisfies readonly {
  id: string;
  label: string;
  unit: KpiUnit;
  agg: Agg;
  tone: ChangeTone;
  read: (r: CardioRow) => number | null;
}[];

/**
 * The strip's workout tiles from counted cardio rows, one per CARDIO_LAST30 figure, always all of
 * them: the Overview's windows and figure (`last30Windows`, `workoutFigure`, `kpiTile`), so a
 * figure with no data in a window is null, and its change null. The strip is one slim row, so a
 * tile carries no per-source split (the Overview's tiles do).
 */
export function cardioLast30Workouts(rows: readonly CardioRow[], now: Date): KpiTile[] {
  const w = last30Windows(now);
  return CARDIO_LAST30.map((spec) => {
    const readings = rows.flatMap((r): Reading[] => {
      const value = spec.read(r);
      return value === null ? [] : [{ source: r.source, day: dayOf(r), at: r.startedAt, value }];
    });
    const { value, baseline } = workoutFigure(readings, spec.agg, w);
    return kpiTile({ ...spec, against: 'previous' }, { value, baseline });
  });
}

/**
 * The strip's body figure: resting heart rate's mean over the last 30 days against the 30 before,
 * from the source Settings ranks first (`measureFigure`). It reads no workout, so no type narrows
 * it. Empty when no connected source reports it.
 */
export function cardioLast30Body(db: Database, connected: readonly SourceId[], now: Date): KpiTile[] {
  const f = measureFigure(db, 'restingHeartRate', connected, overridesIn(db), last30Windows(now), 'mean', 'previous');
  if (!f) return [];
  const spec = { id: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm', against: 'previous', tone: toneOf('restingHeartRate') } as const;
  return [kpiTile(spec, f)];
}

/** One range's lines for one metric, unordered: a type's qualifying workouts, by step, as percent change. */
function fitnessLines(rows: readonly CardioRow[], m: FitnessMetricId, since: string, today: string): FitnessLine[] {
  const byType = new Map<string, { day: string; value: number }[]>();
  for (const r of rows) {
    const day = dayOf(r);
    const value = metricValue(r, m);
    if (day < since || day > today || value === null) continue;
    const key = nameKey(r.kind);
    byType.set(key, [...(byType.get(key) ?? []), { day, value }]);
  }
  return [...byType].flatMap(([key, ws]) => {
    if (ws.length < FITNESS_MIN_WORKOUTS) return [];
    const steps = new Map<number, number[]>();
    for (const w of ws) {
      const i = Math.floor(daysBetween(since, w.day) / FITNESS_STEP_DAYS);
      steps.set(i, [...(steps.get(i) ?? []), w.value]);
    }
    const means = [...steps]
      .sort(([a], [b]) => a - b)
      .map(([i, vs]) => ({ day: addDays(since, i * FITNESS_STEP_DAYS), mean: mean(vs) }));
    const first = means[0]?.mean ?? null;
    // metricValue is never 0, so a first mean is above 0 and every percent is a number.
    const points = means.map((p) => ({ day: p.day, value: percentChange(p.mean, first) ?? 0 }));
    return [{ key, points, workouts: ws.length }];
  });
}

/**
 * The Cardio page's fitness trend from counted cardio rows: per range and metric, a line per
 * workout type with FITNESS_MIN_WORKOUTS qualifying workouts. `labels` maps a kind's `nameKey` to
 * its Settings label; a kind missing from it is shown as its `kindLabel`.
 */
export function cardioFigures(rows: readonly CardioRow[], labels: ReadonlyMap<string, string>, today: string): FitnessTrend {
  const ranges = CARDIO_RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) ?? today }));
  const lines = Object.fromEntries(
    ranges.map((r) => [r.id, Object.fromEntries(FITNESS_METRICS.map((m) => [m.id, fitnessLines(rows, m.id, r.since, today)]))]),
  ) as FitnessTrend['lines'];

  const label = new Map(rows.map((r) => [nameKey(r.kind), typeLabel(r.kind, labels)]));
  // The longest range holds every shorter one, so a type's most is its count there.
  const most = new Map<string, number>();
  for (const l of Object.values(lines).flatMap((ms) => Object.values(ms).flat())) {
    most.set(l.key, Math.max(most.get(l.key) ?? 0, l.workouts));
  }
  const types = [...most]
    .map(([key, n]) => ({ key, label: label.get(key) ?? key, n }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .map(({ key, label }) => ({ key, label }));
  const order = new Map(types.map((t, i) => [t.key, i]));
  const byOrder = (a: FitnessLine, b: FitnessLine) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);
  for (const metrics of Object.values(lines)) for (const ls of Object.values(metrics)) ls.sort(byOrder);
  return { ranges, types, lines };
}

/**
 * "Your workouts": what makes workouts the same, and how a row reads. Drafts, to tune on real data.
 * - `minutes`: lengths by time (Peloton's class lengths). A workout is that length when its duration
 *   is within `tolerance` of it either side, bounds included (27:00 to 33:00 for 30). The windows
 *   never overlap, so a workout has at most one length; a duration between them (24 min) has none
 *   and is in no row. A workout with distance and no output is grouped by its time too, and ranked by pace.
 * - `minTimes`: attempts a type and length needs before it is a row.
 * - `trendAttempts`: the trend compares the mean of the newest this-many valued attempts with the
 *   mean of the this-many before (fewer, half each, when there are not twice as many).
 * - `steadyPercent`: a trend inside ± this percent is steady.
 */
export const YOUR_WORKOUTS = {
  minutes: [5, 10, 15, 20, 30, 45, 60, 90],
  tolerance: 0.1,
  minTimes: 2,
  trendAttempts: 3,
  steadyPercent: 2,
} as const;

/** A workout's length: the `YOUR_WORKOUTS.minutes` its duration is within tolerance of, else null. */
export function lengthOf(r: CardioRow): number | null {
  const s = r.durationS;
  if (s === null) return null;
  return YOUR_WORKOUTS.minutes.find((m) => Math.abs(s - m * 60) <= YOUR_WORKOUTS.tolerance * m * 60) ?? null;
}

/** What a best is chosen among: a workout with its value at the row's measure. */
type Valued = { id: string; startedAt: string; value: number };

/**
 * Whether `a` beats `b` at a measure: higher output or lower pace; on a tie the earlier workout,
 * then the lower id. The one place the tie rule lives.
 */
export function beats(a: Valued, b: Valued, measure: 'output' | 'pace'): boolean {
  if (a.value !== b.value) return measure === 'output' ? a.value > b.value : a.value < b.value;
  return a.startedAt < b.startedAt || (a.startedAt === b.startedAt && a.id < b.id);
}

/** One attempt at a repeated workout. */
export type Attempt = {
  /** The merged workout's id, which its sheet opens. */
  id: string;
  name: string;
  /** The server-local day it started. */
  day: string;
  startedAt: string;
  durationS: number | null;
  avgHr: number | null;
  /** Its value at the row's measure (`metricValue`): kJ, or seconds per metre; null without one. */
  value: number | null;
  /** It has a sheet (`hasSheet`), so its name opens it. */
  opens: boolean;
};

/** One repeated workout: a type at one length, done at least `YOUR_WORKOUTS.minTimes` times. */
export type RepeatedWorkout = {
  /** `${type} ${minutes}`. */
  key: string;
  /** The type's `nameKey`. */
  type: string;
  /** The type's label, as the fitness trend's. */
  label: string;
  minutes: number;
  /** '30 min'. */
  lengthLabel: string;
  /** What ranks it: output when any attempt has it, else pace when any has distance, else nothing (no best). */
  measure: 'output' | 'pace' | null;
  times: number;
  /** The whole mean of the attempts' average heart rates; null when none has one. */
  avgHr: number | null;
  /** Every attempt, oldest first. */
  attempts: Attempt[];
  latest: Attempt;
  /** The best attempt (`beats`); null without a measure. */
  best: Attempt | null;
  /** The best of the attempts before the best was set; null when it was the first valued one. */
  previousBest: Attempt | null;
  /** Whole percent change of the newest valued attempts against those before; null with fewer than two. */
  trend: { change: number; direction: 'better' | 'worse' | 'steady' } | null;
};

const byStart = (a: { startedAt: string; id: string }, b: { startedAt: string; id: string }) =>
  a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** The trend of valued attempts, oldest first (`YOUR_WORKOUTS.trendAttempts`, `steadyPercent`). */
function trendOf(values: readonly number[], measure: 'output' | 'pace'): RepeatedWorkout['trend'] {
  const k = Math.min(YOUR_WORKOUTS.trendAttempts, Math.floor(values.length / 2));
  if (k === 0) return null;
  // metricValue is never 0, so the earlier mean is above 0 and the change is a number.
  const change = percentChange(mean(values.slice(-k)), mean(values.slice(-2 * k, -k))) ?? 0;
  if (Math.abs(change) < YOUR_WORKOUTS.steadyPercent) return { change, direction: 'steady' };
  return { change, direction: change > 0 === (measure === 'output') ? 'better' : 'worse' };
}

/**
 * "Your workouts" from counted cardio rows: one row per type (`nameKey`) and length (`lengthOf`)
 * done at least `YOUR_WORKOUTS.minTimes` times, with every attempt, the latest, the best and the
 * best before it (`beats` on `metricValue`, so an impossible value is never a best), and the trend.
 * `opens` says, by merged id, whether a workout has a sheet. Most done first, then the latest
 * newest, then by label, then shortest.
 */
export function yourWorkouts(
  rows: readonly CardioRow[],
  labels: ReadonlyMap<string, string>,
  opens: (id: string) => boolean,
): RepeatedWorkout[] {
  const groups = new Map<string, { type: string; minutes: number; rows: CardioRow[] }>();
  for (const r of rows) {
    const key = nameKey(r.kind);
    const minutes = lengthOf(r);
    if (minutes === null) continue;
    const group = groups.get(`${key} ${minutes}`) ?? { type: key, minutes, rows: [] };
    group.rows.push(r);
    groups.set(`${key} ${minutes}`, group);
  }
  return [...groups]
    .flatMap(([key, g]): RepeatedWorkout[] => {
      if (g.rows.length < YOUR_WORKOUTS.minTimes) return [];
      const sorted = [...g.rows].sort(byStart);
      const measure = (['output', 'pace'] as const).find((m) => sorted.some((r) => metricValue(r, m) !== null)) ?? null;
      const attempts = sorted.map(
        (r): Attempt => ({
          id: r.id,
          name: displayName(r.name, r.kind),
          day: dayOf(r),
          startedAt: r.startedAt,
          durationS: r.durationS,
          avgHr: r.avgHr,
          value: measure === null ? null : metricValue(r, measure),
          opens: opens(r.id),
        }),
      );
      const latest = attempts.at(-1);
      if (!latest) return [];
      const valued = attempts.filter((a): a is Attempt & Valued => a.value !== null);
      const bestOf = (as: (Attempt & Valued)[]) =>
        measure === null ? null : as.reduce<(Attempt & Valued) | null>((b, a) => (b === null || beats(a, b, measure) ? a : b), null);
      const best = bestOf(valued);
      const hrs = attempts.flatMap((a) => (a.avgHr !== null && a.avgHr > 0 ? [a.avgHr] : []));
      return [
        {
          key,
          type: g.type,
          label: typeLabel(g.rows[0]?.kind ?? g.type, labels),
          minutes: g.minutes,
          lengthLabel: `${g.minutes} min`,
          measure,
          times: attempts.length,
          avgHr: hrs.length === 0 ? null : Math.round(mean(hrs)),
          attempts,
          latest,
          best,
          previousBest: best === null ? null : bestOf(valued.slice(0, valued.indexOf(best))),
          trend: measure === null ? null : trendOf(valued.map((a) => a.value), measure),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.times - a.times ||
        b.latest.startedAt.localeCompare(a.latest.startedAt) ||
        a.label.localeCompare(b.label) ||
        a.minutes - b.minutes,
    );
}

/**
 * Time in each heart-rate zone over the last 30 days (RANGES' '30d'), from counted cardio rows'
 * samples (`timeInZones`), each workout against the max heart rate of its day (`maxHrOn`). A
 * workout's duration its samples do not cover, all of it when it has none, is time without heart
 * rate; a workout with neither duration nor samples adds nothing.
 */
export function heartRateZones(rows: readonly CardioRow[], maxHeartRate: MaxHeartRate | null, today: string): HeartRateZones {
  const since = rangeSince(today, RANGES.find((r) => r.id === '30d') ?? RANGES[0]) ?? today;
  const seconds = CARDIO_ZONES.map(() => 0);
  let noHeartRateS = 0;
  for (const r of rows) {
    const day = dayOf(r);
    if (day < since || day > today) continue;
    if (!r.hrSeries?.length) {
      noHeartRateS += r.durationS ?? 0;
      continue;
    }
    const maxHr = maxHrOn(maxHeartRate, day);
    if (maxHr === null) continue;
    const zoned = timeInZones(r.hrSeries, r.durationS, maxHr);
    zoned.forEach((s, i) => {
      seconds[i] = (seconds[i] ?? 0) + s;
    });
    noHeartRateS += Math.max(0, (r.durationS ?? 0) - zoned.reduce((a, b) => a + b, 0));
  }
  const zones = maxHeartRate === null ? null : CARDIO_ZONES.map((z, i) => ({ from: z.from, seconds: seconds[i] ?? 0 }));
  return { since, zones, noHeartRateS, totalS: (zones ?? []).reduce((a, z) => a + z.seconds, noHeartRateS) };
}

/**
 * The Cardio page, from every counted cardio and strength record of the connected sources, read
 * once. The cardio records are narrowed by `ofType` to `type` when it is one of the families with
 * data (`cardioTypes`); any other value is every type. Under a family the trend, Your workouts and
 * zones still group by kind. From those rows: the fitness trend (whose lines keep to their ranges)
 * and the repeated workouts over all time, the last 30 days' heart rate zones and workout figures.
 * The weekly effort (`effortOf`) reads strength records too, which a family leaves out (no strength
 * kind is in one). The body figure reads no workout, so the type never narrows it.
 * `opens` says, by merged id, whether a workout has a sheet (`opensSheet` in workouts.ts).
 */
export function cardioPage(db: Database, connected: readonly SourceId[], now: Date, type: string | null = null): CardioPage {
  const labels = new Map(workoutKinds(db, connected).map((k) => [k.key, k.label]));
  const ctx = effortContext(db, connected);
  const today = localDate(now);
  // From the start ('' sorts before every time): repeated workouts are all time; the others keep to their spans.
  const scored = cardioRows(db, connected, ctx, '', EFFORT_TYPES);
  const all = scored.filter((r) => r.workoutType === 'cardio');
  const types = cardioTypes(all);
  const applied = types.find((t) => t.key === type)?.key ?? null;
  const rows = ofType(all, applied);
  return {
    ...cardioFigures(rows, labels, today),
    workouts: yourWorkouts(rows, labels, opensSheet(db, connected)),
    heartRateZones: heartRateZones(rows, ctx.maxHeartRate, today),
    effort: effortOf(ofType(scored, applied), ctx, today),
    last30: { workouts: cardioLast30Workouts(rows, now), body: cardioLast30Body(db, connected, now) },
    filter: { types, type: applied },
  };
}

/** Calendar days in a body signal's trailing mean, the day itself included. A draft, to tune on real data. */
export const SIGNAL_SMOOTHING_DAYS = 28;

/** The body signals the Cardio page charts, in display order, with their unit. */
export const SIGNALS = [
  { measure: 'restingHeartRate', unit: 'bpm' },
  { measure: 'hrv', unit: 'ms' },
] as const satisfies readonly { measure: DailyMeasureId; unit: string }[];

type DayValue = { day: string; value: number };

/**
 * Each reading's trailing mean: the mean of the readings from `days` − 1 days before it through
 * its own day. Points fall only on days with a reading; a missed day is skipped, never 0. Oldest first.
 */
export function rollingMean(points: readonly DayValue[], days: number): DayValue[] {
  let start = 0;
  let sum = 0;
  return points.map((p, i) => {
    sum += p.value;
    const from = addDays(p.day, -(days - 1));
    for (; (points[start]?.day ?? p.day) < from; start++) sum -= points[start]?.value ?? 0;
    return { day: p.day, value: sum / (i - start + 1) };
  });
}

type SignalSource = { id: SourceId; label: string } | null;

export type CardioSignal = {
  id: DailyMeasureId;
  label: string;
  unit: (typeof SIGNALS)[number]['unit'];
  /** The newest value's source, named only when two or more connected sources report it. */
  source: SignalSource;
  /** The last smoothed value. */
  latest: number;
  /** The SIGNAL_SMOOTHING_DAYS trailing mean, from the longest range's first day, oldest first. */
  points: DayValue[];
  /** Whole percent of the smoothed line per range (see changeOver); null when there is nothing to compare. */
  change: Record<CardioRangeId, number | null>;
  tone: ChangeTone;
};

export type Vo2Figure = {
  /** The newest reading, as sent. */
  latest: DayValue;
  /** Whole percent of the readings per range (see changeOver). */
  change: Record<CardioRangeId, number | null>;
  source: SignalSource;
};

export type CardioSignals = {
  ranges: CardioPage['ranges'];
  /** One per SIGNALS measure a connected source reports. */
  signals: CardioSignal[];
  /** Null unless a connected source has sent VO2 max. */
  vo2Max: Vo2Figure | null;
};

/** A measure's resolved values and the connected sources reporting it, best first; null when none does. */
export type SignalSeries = { values: DailyValue[]; sources: SourceId[] } | null;

const signalSource = (series: NonNullable<SignalSeries>): SignalSource => {
  const winner = series.values.at(-1)?.source;
  return winner && series.sources.length >= 2 ? { id: winner, label: sourceLabel(winner) } : null;
};

/** The body signals figures from each measure's resolved history; smoothing and change run on the whole history. */
export function cardioSignalFigures(
  series: Record<(typeof SIGNALS)[number]['measure'] | 'vo2Max', SignalSeries>,
  today: string,
): CardioSignals {
  const ranges = CARDIO_RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) ?? today }));
  const shownFrom = ranges.reduce((first, r) => (r.since < first ? r.since : first), today);
  const changes = (points: readonly DayValue[]) =>
    Object.fromEntries(ranges.map((r) => [r.id, changeOver(points, r.since)])) as Record<CardioRangeId, number | null>;
  const signals = SIGNALS.flatMap(({ measure, unit }): CardioSignal[] => {
    const s = series[measure];
    const smoothed = s ? rollingMean(s.values, SIGNAL_SMOOTHING_DAYS) : [];
    const latest = smoothed.at(-1);
    if (!s || !latest) return [];
    return [
      {
        id: measure,
        label: MEASURES.find((m) => m.id === measure)?.label ?? measure,
        unit,
        source: signalSource(s),
        latest: latest.value,
        points: smoothed.filter((p) => p.day >= shownFrom),
        change: changes(smoothed),
        tone: toneOf(measure),
      },
    ];
  });
  const vo2 = series.vo2Max;
  const newest = vo2?.values.at(-1);
  const vo2Max =
    vo2 && newest
      ? { latest: { day: newest.day, value: newest.value }, change: changes(vo2.values), source: signalSource(vo2) }
      : null;
  return { ranges, signals, vo2Max };
}

/**
 * The Cardio page's body signals: resting heart rate and HRV smoothed, and VO2 max, each resolved
 * per day through the measure ranking from the connected sources that report it. Null, and the
 * section absent, when no connected source reports any of them.
 */
export function cardioSignals(db: Database, connected: readonly SourceId[], now: Date): CardioSignals | null {
  const overrides = overridesIn(db);
  const seriesOf = (id: DailyMeasureId): SignalSeries => {
    const order = reportingSources(db, id, connected, overrides);
    return order.length === 0 ? null : { values: resolvedDailyValues(db, id, order), sources: order };
  };
  const series = { restingHeartRate: seriesOf('restingHeartRate'), hrv: seriesOf('hrv'), vo2Max: seriesOf('vo2Max') };
  if (Object.values(series).every((s) => s === null)) return null;
  return cardioSignalFigures(series, localDate(now));
}
