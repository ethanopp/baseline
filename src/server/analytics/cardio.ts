import type { Database } from 'bun:sqlite';
import { addDays, daysBetween, type Intensity, localDate, weekStart } from '../db';
import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { CARDIO_FAMILIES, type CardioFamily, cardioFamily, displayName, kindLabel } from '../workout-types';
import type { MaxHeartRate } from '../settings';
import { EFFORT_TYPES, type Effort, type EffortContext, type EffortType, effortContext, withSamples, workoutEffort } from './cardio-effort';
import { workoutZones, type ZoneTime, zoneBounds, zoneMaxHrOn } from './cardio-zones';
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
import {
  type Agg,
  changeOver,
  type KpiTile,
  type KpiUnit,
  kpiTile,
  measureFigures,
  percentChange,
  type Reading,
  type ScoreChange,
  windowsOf,
  workoutFigure,
} from './overview';
import { type CardRange, cardRanges, perRange, type RangeId } from './ranges';
import { countedWorkouts, workoutKinds } from './workout-records';
import { opensSheet } from './workouts';

/**
 * The person's usual range: the middle half (25th to 75th percentile) of what came just before. For a
 * week's effort, the weekly sums of the `weeks` before it; for a body signal's day, the readings of the
 * `days` calendar days before it, once there are `minReadings`. A draft, to tune on real data.
 */
export const USUAL_RANGE = { low: 0.25, high: 0.75, weeks: 12, days: 60, minReadings: 30 } as const;

/** A usual range's two ends (`USUAL_RANGE`). */
export type ValueRange = { low: number; high: number };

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
  /** The score was estimated without enough heart rate (`workoutEffort`), not scored from it ("Est."). */
  estimated: boolean;
  /** It has a sheet (`opensSheet`). */
  opens: boolean;
};

export type EffortWeek = {
  /** Sunday, server-local. */
  start: string;
  /** Saturday, server-local. */
  end: string;
  /** The scores of the week's cardio and strength workouts summed; 0 for a week without any. */
  effort: number;
  /** Null until USUAL_RANGE.weeks charted weeks come before this one. */
  range: ValueRange | null;
  /** Null without a range, and while the week is in progress. */
  status: EffortStatus | null;
  /** The week holding today, server-local: its effort is a sum so far, and it has no status until it ends. */
  inProgress: boolean;
  /** Every connected source's cardio and strength workouts that week, newest first. */
  workouts: EffortWorkout[];
};

export type CardioEffort = {
  /** The range choices, each with its server-local first day (null for all time); the screen cuts `weeks` to one. */
  ranges: CardRange[];
  /** Every week since the first scored workout, oldest first; the last is the week in progress. Empty when nothing is scored yet. */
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
  /** Oura's easy, moderate or hard mark, the merged workout's own (its lead record's); null without one. */
  intensity: Intensity | null;
  durationS: number | null;
  distanceM: number | null;
  avgHr: number | null;
  /** Total work in kJ, where the source reports it. */
  output: number | null;
  /**
   * Heart-rate samples, [seconds from start, bpm], from the member whose samples cover most of the
   * workout (`mergeWorkouts`); a workout without any of its own takes the all-day samples over its
   * time (`withSamples`).
   */
  hrSeries: [number, number][] | null;
};

/**
 * The counted workouts of `types` of the connected sources, over all time, each with
 * the all-day samples over its time when it has none of its own (`withSamples`). The one selection
 * of cardio and strength records: the Overview's effort card and the Cardio page (every figure of it
 * but the body measures) read it.
 */
function cardioRows(
  db: Database,
  connected: readonly SourceId[],
  ctx: EffortContext,
  types: readonly EffortType[],
): CardioRow[] {
  const w = countedWorkouts(db, connected);
  return db
    .query<Omit<CardioRow, 'hrSeries'> & { hrSeries: string | null }, string[]>(
      `SELECT id, source, started_at AS startedAt, ended_at AS endedAt, workout_type AS workoutType, name, kind, intensity,
         duration_s AS durationS, distance_m AS distanceM, avg_hr AS avgHr, output, hr_series AS hrSeries
       FROM ${w.sql} w WHERE workout_type IN (${types.map(() => '?').join(', ')})`,
    )
    .all(...w.params, ...types)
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

/** The middle half of the values (`USUAL_RANGE`). */
function middleHalf(values: readonly number[]): ValueRange {
  const sorted = [...values].sort((a, b) => a - b);
  return { low: percentile(sorted, USUAL_RANGE.low), high: percentile(sorted, USUAL_RANGE.high) };
}

/** The usual range from the weekly sums before a week; none unless there are exactly USUAL_RANGE.weeks. */
export function usualRange(previous: readonly number[]): ValueRange | null {
  return previous.length === USUAL_RANGE.weeks ? middleHalf(previous) : null;
}

/** Where a week falls against its usual range; a value on a boundary is within. */
export function statusOf(value: number, range: ValueRange | null): EffortStatus | null {
  if (!range) return null;
  if (value > range.high) return 'above';
  if (value < range.low) return 'below';
  return 'within';
}

/** A counted workout with its score (`workoutEffort`). */
export type ScoredRow = { row: CardioRow; effort: Effort | null };

/**
 * The chart's weeks, from scored counted workouts: from the week holding the first scored workout,
 * so the usual range is never dragged to zero by weeks before any score (none at all without one),
 * to the week holding `today`, which has no status: a partial sum against full weeks would read as
 * "below" for most of every week.
 */
export function weeklyEffort(rows: readonly ScoredRow[], today: string, opens: (id: string) => boolean): EffortWeek[] {
  const scored = [...rows].sort((a, b) => Date.parse(a.row.startedAt) - Date.parse(b.row.startedAt));
  const firstScored = scored.find((s) => s.effort !== null);
  if (!firstScored) return [];
  const first = weekStart(localDate(new Date(firstScored.row.startedAt)));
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
      opens: opens(r.id),
    });
  }
  const weeks: EffortWeek[] = [];
  const sums: number[] = [];
  for (const [start, workouts] of byWeek) {
    const effort = workouts.reduce((total, w) => total + (w.effort ?? 0), 0);
    const range = usualRange(sums.slice(-USUAL_RANGE.weeks));
    const inProgress = start === current;
    const status = inProgress ? null : statusOf(effort, range);
    weeks.push({ start, end: addDays(start, 6), effort, range, status, inProgress, workouts: [...workouts].reverse() });
    sums.push(effort);
  }
  return weeks;
}

/**
 * The weekly effort chart from counted cardio and strength rows. Every workout is scored on read
 * (`workoutEffort`), so history and a ranking or setting change need no sync. Null, and the card
 * absent, when no workout is scored and none waits on a max heart rate; without one, the card asks
 * for it.
 */
export function effortOf(
  rows: readonly CardioRow[],
  ctx: EffortContext,
  today: string,
  opens: (id: string) => boolean,
): CardioEffort | null {
  const needsMaxHeartRate = ctx.maxHeartRate === null && rows.some((r) => r.workoutType === 'cardio' && (r.hrSeries?.length ?? 0) > 0);
  const weeks = weeklyEffort(
    rows.map((row) => ({ row, effort: workoutEffort(row, ctx) })),
    today,
    opens,
  );
  if (weeks.length === 0 && !needsMaxHeartRate) return null;
  return { ranges: cardRanges(today), weeks, needsMaxHeartRate };
}

/** The Overview's cardio effort chart (`effortOf`), over every cardio and strength workout: never filtered. */
export function cardioEffort(db: Database, connected: readonly SourceId[], now: Date): CardioEffort | null {
  const today = localDate(now);
  const ctx = effortContext(db, connected);
  return effortOf(cardioRows(db, connected, ctx, EFFORT_TYPES), ctx, today, opensSheet(db, connected));
}

/** Days per point of a fitness line, counted from the range's first day (all time: the first workout's). A draft, to tune on real data. */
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
 * never moves a fitness line or adds to an output total. Drafts, to tune on real data.
 * - `maxWatts`: the highest average power (output over duration); output without a duration is kept.
 * - `maxSpeedMps`: the highest average speed (distance over duration), in metres per second.
 * - `heartRate`: the average heart rate range, in bpm, that output per heartbeat accepts.
 */
export const PLAUSIBLE = { maxWatts: 600, maxSpeedMps: 20, heartRate: { min: 30, max: 230 } } as const;

/**
 * A workout's value for a fitness metric, or null when it lacks what the metric needs: output per
 * heartbeat (kJ per bpm), output (kJ), or pace (seconds per metre, lower is faster). A zero or a
 * physically impossible value counts as missing (`PLAUSIBLE`). The one rule for which workouts a
 * fitness line or the strip's output counts, and so the one guard against a bad source value.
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
  ranges: CardRange[];
  /**
   * Every type with a line in some range and metric, most qualifying workouts first (over the
   * longest range, its best metric), then by label. Lines are coloured by this order, so a type
   * keeps its colour across switches.
   */
  types: { key: string; label: string }[];
  /** Per range, per metric: the lines, in `types` order; empty when no type has FITNESS_MIN_WORKOUTS. */
  lines: Record<RangeId, Record<FitnessMetricId, FitnessLine[]>>;
};

/** A year's running distance (`distanceByYear`). */
export type DistanceYear = {
  year: number;
  /** A point per day from January 1 to today, dated in this year for both years; `value` is the total so far, in metres. */
  points: DayValue[];
};

/** A cardio family the page can be narrowed to, and its label. */
export type CardioType = { key: CardioFamily; label: string };

/**
 * The Cardio page, narrowed to `filter.type` (null: every type): its fitness trend, weekly effort,
 * distance by year, heart rate zones and headline figures, the last two for every range. `figures`'
 * `body` is the body measures' figures, which a type never narrows.
 */
export type CardioPage = FitnessTrend & {
  /** This year, then last year when it has distance by this day; empty when neither has (`distanceByYear`). */
  distance: DistanceYear[];
  heartRateZones: Record<RangeId, ZoneTime>;
  effort: CardioEffort | null;
  figures: Record<RangeId, { workouts: KpiTile[]; body: KpiTile[] }>;
  /** The families with data, in CARDIO_FAMILIES order, and the one applied. */
  filter: { types: CardioType[]; type: CardioFamily | null };
};

type DayValue = { day: string; value: number };

const dayOf = (r: CardioRow) => localDate(new Date(r.startedAt));
/** A type's on-screen label: its Settings label (`labels`, by `nameKey`), else its `kindLabel`. */
const typeLabel = (kind: string, labels: ReadonlyMap<string, string>) => labels.get(nameKey(kind)) ?? kindLabel(kind);
/** The distance a workout counts for, in metres; a zero counts as none. */
const distanceOf = (r: CardioRow) => ((r.distanceM ?? 0) > 0 ? r.distanceM : null);
const mean = (vs: number[]) => vs.reduce((a, b) => a + b, 0) / vs.length;

/**
 * The rows of one cardio family (`cardioFamily` of the kind: Run, Walk or Ride); null keeps every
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
 * the row has none) and aggregated over the range against the period before it, as the Overview's
 * totals. Output goes through `metricValue`, so an impossible output is left out.
 */
export const CARDIO_FIGURES = [
  { id: 'time', label: 'Time', unit: 'seconds', agg: 'sum', tone: 'normal', read: (r) => r.durationS },
  { id: 'workouts', label: 'Workouts', unit: 'count', agg: 'count', tone: 'normal', read: () => 1 },
  { id: 'distance', label: 'Distance', unit: 'metres', agg: 'sum', tone: 'normal', read: distanceOf },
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
 * The strip's workout tiles over one range from counted cardio rows, one per CARDIO_FIGURES figure,
 * always all of them: the Overview's windows and figure (`windowsOf`, `workoutFigure`, `kpiTile`), so
 * a figure with no data in the range is null, and its change null without any in the period before.
 * The strip is one slim row, so a tile carries no per-source split (the Overview's tiles do).
 */
export function cardioWorkoutTiles(rows: readonly CardioRow[], range: CardRange, today: string): KpiTile[] {
  return CARDIO_FIGURES.map((spec) => {
    const readings = rows.flatMap((r): Reading[] => {
      const value = spec.read(r);
      return value === null ? [] : [{ source: r.source, day: dayOf(r), at: r.startedAt, value }];
    });
    const { value, change, against } = workoutFigure(readings, spec.agg, windowsOf(range, today));
    return kpiTile(spec, { value, change, against });
  });
}

/**
 * The strip's body figure per range: resting heart rate's mean over the range against the period
 * before it, from the source Settings ranks first (`measureFigures`). It reads no workout, so no
 * type narrows it. Empty when no connected source reports it.
 */
function cardioBodyTiles(
  db: Database,
  connected: readonly SourceId[],
  ranges: readonly CardRange[],
  today: string,
): Record<RangeId, KpiTile[]> {
  const measure = 'restingHeartRate';
  const figures = measureFigures(db, { measure, unit: 'bpm', agg: 'mean' }, connected, overridesIn(db), ranges, today);
  const spec = { id: measure, label: 'Resting heart rate', unit: 'bpm', tone: toneOf(measure) } as const;
  return perRange(ranges, (r) => (figures ? [kpiTile(spec, figures[r.id])] : []));
}

/**
 * One range's lines for one metric, unordered: a type's qualifying workouts, by step, as percent
 * change. `since` is null for all time, whose steps count from the first of all the rows, so the
 * points of different lines share their days.
 */
function fitnessLines(rows: readonly CardioRow[], m: FitnessMetricId, since: string | null, today: string): FitnessLine[] {
  const from = since ?? rows.map(dayOf).reduce((a, b) => (b < a ? b : a), today);
  const byType = new Map<string, { day: string; value: number }[]>();
  for (const r of rows) {
    const day = dayOf(r);
    const value = metricValue(r, m);
    if (day < from || day > today || value === null) continue;
    const key = nameKey(r.kind);
    byType.set(key, [...(byType.get(key) ?? []), { day, value }]);
  }
  return [...byType].flatMap(([key, ws]) => {
    if (ws.length < FITNESS_MIN_WORKOUTS) return [];
    const steps = new Map<number, number[]>();
    for (const w of ws) {
      const i = Math.floor(daysBetween(from, w.day) / FITNESS_STEP_DAYS);
      steps.set(i, [...(steps.get(i) ?? []), w.value]);
    }
    const means = [...steps]
      .sort(([a], [b]) => a - b)
      .map(([i, vs]) => ({ day: addDays(from, i * FITNESS_STEP_DAYS), mean: mean(vs) }));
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
  const ranges = cardRanges(today);
  const lines = perRange(
    ranges,
    (r) =>
      Object.fromEntries(FITNESS_METRICS.map((m) => [m.id, fitnessLines(rows, m.id, r.since, today)])) as Record<FitnessMetricId, FitnessLine[]>,
  );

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
 * Distance added up since January 1, this year and by the same day of last year. A day's total holds
 * every workout of that year up to the same month and day, so a February 29 last year first counts on
 * March 1, and on a February 29 last year's total is the one through February 28. Last year is there
 * only when it has distance by this day, so no flat zero line poses as a comparison; with no distance
 * in either year, neither is.
 */
export function distanceByYear(rows: readonly CardioRow[], today: string): DistanceYear[] {
  const thisYear = Number(today.slice(0, 4));
  const newYearsDay = `${today.slice(0, 4)}-01-01`;
  const days = Array.from({ length: daysBetween(newYearsDay, today) + 1 }, (_, i) => addDays(newYearsDay, i));
  const total = (year: number): DistanceYear => {
    const done = rows
      .map((r) => ({ day: dayOf(r), metres: distanceOf(r) ?? 0 }))
      .filter((d) => Number(d.day.slice(0, 4)) === year)
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    let next = 0;
    let value = 0;
    const points = days.map((day) => {
      // Month and day, compared as text.
      for (; (done[next]?.day.slice(5) ?? '~') <= day.slice(5); next++) value += done[next]?.metres ?? 0;
      return { day, value };
    });
    return { year, points };
  };
  const [current, last] = [total(thisYear), total(thisYear - 1)];
  const has = (y: DistanceYear) => (y.points.at(-1)?.value ?? 0) > 0;
  if (has(last)) return [current, last];
  return has(current) ? [current] : [];
}

/**
 * Time in each heart-rate zone over each range: the counted cardio rows' `workoutZones` added up,
 * each worked out once, as its samples are what costs. Each workout's time is placed by the zones of
 * its own day; the bounds shown are today's, so a range that spans a birthday adds up seconds placed
 * against different bounds.
 */
export function heartRateZones(
  rows: readonly CardioRow[],
  maxHeartRate: MaxHeartRate | null,
  ranges: readonly CardRange[],
  today: string,
): Record<RangeId, ZoneTime> {
  const maxToday = zoneMaxHrOn(maxHeartRate, today);
  const timed = rows.map((r) => ({ day: dayOf(r), time: workoutZones(r, maxHeartRate) })).filter((r) => r.day <= today);
  return perRange(ranges, ({ since }) => {
    const each = timed.filter((r) => since === null || r.day >= since).map((r) => r.time);
    const sum = (read: (z: ZoneTime) => number) => each.reduce((a, z) => a + read(z), 0);
    return {
      zones: maxToday === null ? null : zoneBounds(maxToday).map((from, i) => ({ from, seconds: sum((z) => z.zones?.[i]?.seconds ?? 0) })),
      noHeartRateS: sum((z) => z.noHeartRateS),
      totalS: sum((z) => z.totalS),
    };
  });
}

/**
 * The Cardio page, from every counted cardio and strength record of the connected sources, read
 * once. The cardio records are narrowed by `ofType` to `type` when it is one of the families with
 * data (`cardioTypes`); any other value is every type. Under a family the trend still groups by
 * kind. From those rows: the fitness trend (whose lines keep to their ranges), this year's distance
 * against last year's, and each range's heart rate zones and workout figures.
 * The weekly effort (`effortOf`) reads strength records too, which a family leaves out (no strength
 * kind is in one). The body figure reads no workout, so the type never narrows it.
 */
export function cardioPage(db: Database, connected: readonly SourceId[], now: Date, type: string | null = null): CardioPage {
  const labels = new Map(workoutKinds(db, connected).map((k) => [k.key, k.label]));
  const ctx = effortContext(db, connected);
  const today = localDate(now);
  const scored = cardioRows(db, connected, ctx, EFFORT_TYPES);
  const all = scored.filter((r) => r.workoutType === 'cardio');
  const types = cardioTypes(all);
  const applied = types.find((t) => t.key === type)?.key ?? null;
  const rows = ofType(all, applied);
  const ranges = cardRanges(today);
  const body = cardioBodyTiles(db, connected, ranges, today);
  return {
    ...cardioFigures(rows, labels, today),
    distance: distanceByYear(rows, today),
    heartRateZones: heartRateZones(rows, ctx.maxHeartRate, ranges, today),
    effort: effortOf(ofType(scored, applied), ctx, today, opensSheet(db, connected)),
    figures: perRange(ranges, (r) => ({ workouts: cardioWorkoutTiles(rows, r, today), body: body[r.id] })),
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

/**
 * Each reading's usual range (`USUAL_RANGE`): the middle half of the readings of the `days` calendar
 * days before its day, the day itself left out; null with fewer than `minReadings` of them. Oldest
 * first, one per reading, as `rollingMean`.
 */
export function usualDailyRanges(points: readonly DayValue[]): (ValueRange | null)[] {
  let start = 0;
  return points.map((p, i) => {
    const from = addDays(p.day, -USUAL_RANGE.days);
    while ((points[start]?.day ?? p.day) < from) start++;
    return i - start < USUAL_RANGE.minReadings ? null : middleHalf(points.slice(start, i).map((q) => q.value));
  });
}

type SignalSource = { id: SourceId; label: string } | null;

export type CardioSignal = {
  id: DailyMeasureId;
  label: string;
  unit: (typeof SIGNALS)[number]['unit'];
  /** The newest value's source, named only when two or more connected sources report it. */
  source: SignalSource;
  /**
   * Oldest first, one per reading: the SIGNAL_SMOOTHING_DAYS trailing mean, and the day's usual range,
   * which is of the readings themselves (`usualDailyRanges`).
   */
  points: (DayValue & { range: ValueRange | null })[];
  /** Whole percent of the smoothed line per range and what it is against (see changeOver). */
  change: Record<RangeId, ScoreChange>;
  tone: ChangeTone;
};

export type Vo2Figure = {
  /** The newest reading, as sent, however old: the screen shows it only when its day is in the range. */
  latest: DayValue;
  /** Whole percent of the readings per range and what it is against (see changeOver). */
  change: Record<RangeId, ScoreChange>;
  source: SignalSource;
};

export type CardioSignals = {
  ranges: CardRange[];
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

/** The body signals figures from each measure's resolved history; smoothing, usual ranges and change run on the whole history. */
export function cardioSignalFigures(
  series: Record<(typeof SIGNALS)[number]['measure'] | 'vo2Max', SignalSeries>,
  today: string,
): CardioSignals {
  const ranges = cardRanges(today);
  const changes = (points: readonly DayValue[]) => perRange(ranges, (r) => changeOver(points, r.since));
  const signals = SIGNALS.flatMap(({ measure, unit }): CardioSignal[] => {
    const s = series[measure];
    const smoothed = s ? rollingMean(s.values, SIGNAL_SMOOTHING_DAYS) : [];
    if (!s || smoothed.length === 0) return [];
    const usual = usualDailyRanges(s.values);
    return [
      {
        id: measure,
        label: MEASURES.find((m) => m.id === measure)?.label ?? measure,
        unit,
        source: signalSource(s),
        points: smoothed.map((p, i) => ({ ...p, range: usual[i] ?? null })),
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
