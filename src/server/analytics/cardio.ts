import type { Database } from 'bun:sqlite';
import { addDays, daysBetween, localDate, weekStart } from '../db';
import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { displayName, kindLabel } from '../workout-types';
import { type MaxHeartRate, readSettings } from '../settings';
import { CARDIO_ZONES, heartRateEffort, timeInZones } from './cardio-zones';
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
import { percentChange } from './overview';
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
 * The counted cardio workouts of the connected sources, from `from` (an ISO time) on. The one
 * selection of cardio records: the effort card and the Cardio page (its fitness trend, personal
 * bests and heart rate zones) read it.
 */
function cardioRows(db: Database, connected: readonly SourceId[], from: string): CardioRow[] {
  const w = countedWorkouts(db, connected);
  return db
    .query<Omit<CardioRow, 'hrSeries'> & { hrSeries: string | null }, string[]>(
      `SELECT id, source, started_at AS startedAt, name, kind, duration_s AS durationS,
         distance_m AS distanceM, avg_hr AS avgHr, output, effort, effort_source AS effortSource,
         hr_series AS hrSeries
       FROM ${w.sql} w WHERE workout_type = 'cardio' AND started_at >= ?`,
    )
    .all(...w.params, from)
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
 * A workout's value for a fitness metric, or null when it lacks what the metric needs (a zero
 * counts as missing): output per heartbeat (kJ per bpm), output (kJ), or pace (seconds per metre,
 * lower is faster). The one rule for which workouts a fitness line counts.
 */
export function metricValue(r: CardioRow, m: FitnessMetricId): number | null {
  const has = (n: number | null): n is number => n !== null && n > 0;
  if (m === 'perBeat') return has(r.output) && has(r.avgHr) ? r.output / r.avgHr : null;
  if (m === 'output') return has(r.output) ? r.output : null;
  return has(r.distanceM) && has(r.durationS) ? r.durationS / r.distanceM : null;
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

/** The Cardio page: its fitness trend, its personal bests and its heart rate zones. */
export type CardioPage = FitnessTrend & { bests: PersonalBest[]; heartRateZones: HeartRateZones };

const dayOf = (r: CardioRow) => localDate(new Date(r.startedAt));
/** A type's on-screen label: its Settings label (`labels`, by `nameKey`), else its `kindLabel`. */
const typeLabel = (kind: string, labels: ReadonlyMap<string, string>) => labels.get(nameKey(kind)) ?? kindLabel(kind);
const mean = (vs: number[]) => vs.reduce((a, b) => a + b, 0) / vs.length;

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
 * Personal bests' standard lengths and how a workout matches one. Drafts, to tune on real data.
 *
 * - `minutes`: lengths by time; a type's best there is its highest output (kJ).
 * - `km`: lengths by distance; a type's best there is its fastest pace.
 * - `tolerance`: a workout matches a length when within this share of it either side, bounds
 *   included (±10%: 27 to 33 minutes for 30). The windows of these lengths never overlap, so a
 *   workout matches at most one length of each kind.
 */
export const PERSONAL_BESTS = {
  minutes: [20, 30, 45, 60],
  km: [5, 10],
  tolerance: 0.1,
} as const;

/** One personal best: a type's best workout at one standard length. */
export type PersonalBest = {
  /** The type's `nameKey`. */
  key: string;
  /** The type's label, as the fitness trend's. */
  label: string;
  /** The standard length, as `PERSONAL_BESTS` gives it, with its name ('30 min', '5 km'). */
  length: { by: 'minutes' | 'km'; value: number; label: string };
  /** What ranks it: output for a time length, pace for a distance length. */
  measure: 'output' | 'pace';
  /** Output in kJ (highest wins), or pace in seconds per metre (lowest wins); from `metricValue`. */
  value: number;
  /** The merged workout's id, which its sheet opens. */
  id: string;
  name: string;
  /** The server-local day it started. */
  day: string;
  /** It has a sheet (`hasSheet`), so its name opens it. */
  opens: boolean;
};

/** Each standard length: what it is measured by, the workout's actual amount of it, and what ranks it. */
const LENGTHS = [
  ...PERSONAL_BESTS.minutes.map((value) => ({
    length: { by: 'minutes' as const, value, label: `${value} min` },
    actual: (r: CardioRow) => (r.durationS === null ? null : r.durationS / 60),
    measure: 'output' as const,
  })),
  ...PERSONAL_BESTS.km.map((value) => ({
    length: { by: 'km' as const, value, label: `${value} km` },
    actual: (r: CardioRow) => (r.distanceM === null ? null : r.distanceM / 1000),
    measure: 'pace' as const,
  })),
];

/** Whether an amount is within PERSONAL_BESTS.tolerance of a length, bounds included. */
const matchesLength = (actual: number, length: number) =>
  Math.abs(actual - length) <= PERSONAL_BESTS.tolerance * length;

/**
 * Each type's best workout at each standard length (`PERSONAL_BESTS`), from counted cardio rows:
 * the highest output at a time length, the fastest pace at a distance length, each value from
 * `metricValue`, so a workout without it is left out. What a type is ranked by comes from its
 * workouts' data, never its source or name: one with output and distance can have both. On a tie
 * the earlier workout keeps the record, then the lower id. Types most counted workouts first, then
 * by label; within a type, time lengths then distance lengths, each shortest first. A length no
 * workout matches has no entry.
 */
export function personalBests(rows: readonly CardioRow[], labels: ReadonlyMap<string, string>): Omit<PersonalBest, 'opens'>[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(nameKey(r.kind), (counts.get(nameKey(r.kind)) ?? 0) + 1);
  // By type, then by its position in LENGTHS: the record holder and its value.
  const best = new Map<string, Map<number, { r: CardioRow; value: number }>>();
  for (const r of rows) {
    LENGTHS.forEach((l, slot) => {
      const actual = l.actual(r);
      const value = metricValue(r, l.measure);
      if (actual === null || value === null || !matchesLength(actual, l.length.value)) return;
      const type = best.get(nameKey(r.kind)) ?? new Map<number, { r: CardioRow; value: number }>();
      best.set(nameKey(r.kind), type);
      const kept = type.get(slot);
      const tie = kept !== undefined && value === kept.value;
      if (
        !kept ||
        (l.measure === 'output' ? value > kept.value : value < kept.value) ||
        (tie && (r.startedAt < kept.r.startedAt || (r.startedAt === kept.r.startedAt && r.id < kept.r.id)))
      ) {
        type.set(slot, { r, value });
      }
    });
  }
  return [...best]
    .map(([key, type]) => ({ key, type, label: typeLabel([...type.values()][0]?.r.kind ?? key, labels) }))
    .sort((a, b) => (counts.get(b.key) ?? 0) - (counts.get(a.key) ?? 0) || a.label.localeCompare(b.label))
    .flatMap(({ key, type, label }) =>
      LENGTHS.flatMap((l, slot) => {
        const kept = type.get(slot);
        if (!kept) return [];
        const { r, value } = kept;
        return [{ key, label, length: l.length, measure: l.measure, value, id: r.id, name: displayName(r.name, r.kind), day: dayOf(r) }];
      }),
    );
}

/**
 * Time in each heart-rate zone over the last 30 days (RANGES' '30d'), from counted cardio rows'
 * samples (`timeInZones`), each workout against the max heart rate of its day (`maxHrOn`). A
 * workout's duration its samples do not cover, all of it when it has none, is time without heart
 * rate; a workout with neither duration nor samples adds nothing. `type`, a kind's `nameKey` (as
 * FitnessTrend's types), keeps one type; all types without it.
 */
export function heartRateZones(
  rows: readonly CardioRow[],
  maxHeartRate: MaxHeartRate | null,
  today: string,
  type?: string,
): HeartRateZones {
  const since = rangeSince(today, RANGES.find((r) => r.id === '30d') ?? RANGES[0]) ?? today;
  const seconds = CARDIO_ZONES.map(() => 0);
  let noHeartRateS = 0;
  for (const r of rows) {
    const day = dayOf(r);
    if (day < since || day > today || (type !== undefined && nameKey(r.kind) !== type)) continue;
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
 * The Cardio page, from every counted cardio record of the connected sources: the fitness trend
 * (whose lines keep to their ranges), the personal bests over all time, and the last 30 days' heart
 * rate zones. `opens` says, by merged id, whether a workout has a sheet (`opensSheet` in workouts.ts).
 */
export function cardioPage(db: Database, connected: readonly SourceId[], now: Date): CardioPage {
  const labels = new Map(workoutKinds(db, connected).map((k) => [k.key, k.label]));
  // From the start ('' sorts before every time): bests are all time; the trend keeps to its ranges.
  const rows = cardioRows(db, connected, '');
  const opens = opensSheet(db, connected);
  return {
    ...cardioFigures(rows, labels, localDate(now)),
    bests: personalBests(rows, labels).map((b) => ({ ...b, opens: opens(b.id) })),
    heartRateZones: heartRateZones(rows, readSettings(db).maxHeartRate, localDate(now)),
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
