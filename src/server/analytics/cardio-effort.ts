import type { Database } from 'bun:sqlite';
import { type Intensity, localDate } from '../db';
import { type MaxHeartRate, readSettings } from '../settings';
import type { SourceId } from '../sources';
import { ouraSamplesBetween } from '../sources/oura';
import { cardioFamily } from '../workout-types';
import { coverage, sampleSeconds } from './hr-samples';
import { reportingSources, resolvedDailyValues } from './measures';
import { AGE_MAX_HR_TANAKA, maxHrOn, median } from './muscles';

/**
 * Baseline's effort score, in one place (engineering.md: constants in one place), and the one rule
 * for a workout's effort wherever it is shown or summed: the cardio effort chart (cardio.ts) and the
 * workout sheet (workouts.ts). The heart-rate formula and the cardio estimate are both Baseline's
 * reverse engineering of Oura's Cardio Effort, fitted by the owner on estimates Oura gave for test
 * entries (2027-01-02). They are not Oura's formula and can differ from Oura's figures; they are to
 * be replaced by Oura's own values once Oura's API offers them (issue #88).
 *
 * With heart rate, each sample's heart rate reserve HRR = (bpm − resting) / (max − resting), limited
 * to 0..1, and effort = scale × (Σ minutes × max(HRR − floor, 0) × e^(growth × HRR)) ^ power, each
 * sample lasting until the next, at most HR_SAMPLE_MAX_S and never past the end (`sampleSeconds`).
 * - `restingDays`, `restingFallback`: resting heart rate on a workout's day is the median of the last
 *   this-many daily values up to that day, or the fallback when there is none.
 * - Max heart rate from age, when only a birthday is set, is AGE_MAX_HR_TANAKA (208 − 0.7 × age on
 *   the day, muscles.ts), unrounded. The heart rate zones round the same down to whole bpm; the
 *   muscle map keeps its own 220 − age (muscle-load.ts AGE_MAX_HR).
 * - `strengthCoverage`, `strengthEstimate`: a strength workout whose samples cover less than this
 *   share of it is estimated from its length instead: perMinute × minutes + plus, marked estimated.
 * - `cardioCoverage`, `cardioEstimate`: a cardio workout whose samples cover less than this share of
 *   it is estimated instead: its row's value for a `minutes`-long workout at its Oura intensity
 *   (moderate without one), times (its minutes / `minutes`) ^ `power`, marked estimated. A running
 *   kind (`cardioFamily` 'run') takes the `running` row; walking, cycling and every other cardio
 *   kind take the `walking` row.
 */
export const EFFORT = {
  scale: 0.9558,
  floor: 0.1425,
  growth: 2.1071,
  power: 0.8994,
  restingDays: 14,
  restingFallback: 60,
  strengthCoverage: 0.5,
  strengthEstimate: { perMinute: 0.56, plus: 2.7 },
  cardioCoverage: 0.25,
  cardioEstimate: {
    minutes: 30,
    power: 0.77,
    running: { easy: 45, moderate: 46, hard: 52 },
    walking: { easy: 11, moderate: 20, hard: 52 },
  },
} as const;

/** The workout types that get an effort score; every other type is neither scored nor summed. */
export const EFFORT_TYPES = ['cardio', 'strength'] as const;
export type EffortType = (typeof EFFORT_TYPES)[number];

/** A workout's effort, and whether it was estimated (without enough heart rate) rather than scored from heart rate. */
export type Effort = { value: number; estimated: boolean };

type Series = readonly (readonly [number, number])[];
type DayValue = { day: string; value: number };

/** What the score needs that is not the workout's own: the settings, resting heart rate and other samples. */
export type EffortContext = {
  maxHeartRate: MaxHeartRate | null;
  /** The resolved daily resting heart rate, oldest first. */
  resting: readonly DayValue[];
  /** All-day heart-rate samples within [startMs, endMs] as [seconds from start, bpm]; empty without a source of them. */
  samplesBetween: (startMs: number, endMs: number) => [number, number][];
};

/**
 * The context from the database: the max heart rate setting, the restingHeartRate measure resolved
 * per day from the sources that report it (`reportingSources`), and Oura's all-day samples when Oura
 * is connected (the only source of them).
 */
export function effortContext(db: Database, connected: readonly SourceId[]): EffortContext {
  return {
    maxHeartRate: readSettings(db).maxHeartRate,
    resting: resolvedDailyValues(db, 'restingHeartRate', reportingSources(db, 'restingHeartRate', connected)),
    samplesBetween: connected.includes('oura') ? (from, to) => ouraSamplesBetween(db, from, to) : () => [],
  };
}

/** Resting heart rate on `day`: the median of the last EFFORT.restingDays values (oldest first) up to it, else the fallback. */
export function restingHrOn(values: readonly DayValue[], day: string): number {
  const upTo = values.findLastIndex((v) => v.day <= day);
  const last = values.slice(Math.max(0, upTo + 1 - EFFORT.restingDays), upTo + 1).map((v) => v.value);
  return last.length === 0 ? EFFORT.restingFallback : median(last);
}

/** Max heart rate for effort on `day`: as set, or AGE_MAX_HR_TANAKA from age that day; null with neither. */
export function effortMaxHrOn(setting: MaxHeartRate | null, day: string): number | null {
  return maxHrOn(setting, day, (age) => AGE_MAX_HR_TANAKA.base - AGE_MAX_HR_TANAKA.perYear * age);
}

/** The score from heart-rate samples (the formula above); null without samples or when max is not above resting. */
export function heartRateScore(series: Series, durationS: number | null, resting: number, max: number): number | null {
  if (series.length === 0 || max <= resting) return null;
  const seconds = sampleSeconds(series, durationS);
  let sum = 0;
  series.forEach(([, bpm], i) => {
    const hrr = Math.min(1, Math.max(0, (bpm - resting) / (max - resting)));
    sum += ((seconds[i] ?? 0) / 60) * Math.max(hrr - EFFORT.floor, 0) * Math.exp(EFFORT.growth * hrr);
  });
  return EFFORT.scale * sum ** EFFORT.power;
}

/** What the score reads of a workout. */
export type EffortInput = {
  startedAt: string;
  durationS: number | null;
  workoutType: string;
  kind: string;
  /** Oura's easy, moderate or hard mark; null without one. */
  intensity: Intensity | null;
  hrSeries: Series | null;
};

/** A cardio workout's estimate from its kind, intensity and length (EFFORT.cardioEstimate); null without a length. */
export function cardioEstimate(w: EffortInput): Effort | null {
  if (!w.durationS) return null;
  const { minutes, power, running, walking } = EFFORT.cardioEstimate;
  const row = cardioFamily(w.kind) === 'run' ? running : walking;
  return { value: row[w.intensity ?? 'moderate'] * (w.durationS / 60 / minutes) ** power, estimated: true };
}

/**
 * A workout's effort: the one rule. A strength workout whose samples cover under
 * EFFORT.strengthCoverage of it, or that heart rate cannot score, is estimated from its length. A
 * cardio workout whose samples cover under EFFORT.cardioCoverage of it, or that heart rate cannot
 * score (no samples, no max heart rate, max not above resting), is estimated from its kind,
 * intensity and length (`cardioEstimate`). Either estimate is null without a length. Any other
 * workout is scored from heart rate, else not at all (null, never 0).
 */
export function workoutEffort(w: EffortInput, ctx: EffortContext): Effort | null {
  const day = localDate(new Date(w.startedAt));
  const series = w.hrSeries ?? [];
  const max = effortMaxHrOn(ctx.maxHeartRate, day);
  const fromHr = max === null ? null : heartRateScore(series, w.durationS, restingHrOn(ctx.resting, day), max);
  if (w.workoutType === 'strength' && (fromHr === null || coverage(series, w.durationS) < EFFORT.strengthCoverage)) {
    const { perMinute, plus } = EFFORT.strengthEstimate;
    return w.durationS ? { value: perMinute * (w.durationS / 60) + plus, estimated: true } : null;
  }
  if (w.workoutType === 'cardio' && (fromHr === null || coverage(series, w.durationS) < EFFORT.cardioCoverage)) {
    return cardioEstimate(w);
  }
  return fromHr === null ? null : { value: fromHr, estimated: false };
}

/**
 * A workout with no heart-rate samples of its own takes the all-day samples between its start and
 * end (`EffortContext.samplesBetween`), and their mean as its average heart rate when it has none:
 * for its score and its heart-rate figures. A workout with samples of its own is returned as it is.
 */
export function withSamples<T extends { startedAt: string; endedAt: string; avgHr: number | null; hrSeries: [number, number][] | null }>(
  w: T,
  ctx: EffortContext,
): T {
  if (w.hrSeries?.length) return w;
  const series = ctx.samplesBetween(Date.parse(w.startedAt), Date.parse(w.endedAt));
  if (series.length === 0) return w;
  return { ...w, hrSeries: series, avgHr: w.avgHr ?? series.reduce((a, [, bpm]) => a + bpm, 0) / series.length };
}
