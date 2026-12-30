import { localDate } from '../db';
import type { MaxHeartRate } from '../settings';
import { maxHrOn } from './muscles';

/**
 * The heart rate zones (the Cardio page's Heart rate zones card and a workout's sheet) and how long each heart-rate sample
 * counts for, in one place (engineering.md: constants in one place). The effort score
 * (cardio-effort.ts) reads `sampleSeconds`; the muscle map's zones (muscle-load.ts) are a separate scale.
 */

/**
 * The five heart-rate zones, each by its lower bound, a fraction of max heart rate (inclusive:
 * exactly 65% is the second zone, exactly 95% the fifth), the bounds Peloton publishes
 * (https://www.onepeloton.com/blog/strive-score). The one table of zone bounds.
 */
export const CARDIO_ZONES = [
  { from: 0 },
  { from: 0.65 },
  { from: 0.75 },
  { from: 0.85 },
  { from: 0.95 },
] as const;

/**
 * The longest time one heart-rate sample stands for, in seconds; a longer gap to the next sample is
 * not filled. Peloton's graph samples every 5 s, so it never reaches this; Oura's samples may be
 * sparser. A draft, to confirm on real data (docs/peloton-field-note.md).
 */
export const HR_SAMPLE_MAX_S = 60;

type Series = readonly (readonly [number, number])[];

/** The index in CARDIO_ZONES of the highest zone whose lower bound `bpm` reaches. */
export function zoneOf(bpm: number, maxHr: number): number {
  const share = bpm / maxHr;
  let zone = 0;
  CARDIO_ZONES.forEach((z, i) => {
    if (share >= z.from) zone = i;
  });
  return zone;
}

/**
 * The seconds each heart-rate sample ([seconds from start, bpm], in time order as every source
 * stores them) stands for, in order. Each sample counts from its own time until the next sample, at
 * most HR_SAMPLE_MAX_S and never past `durationS`; time before the first sample is not counted.
 */
export function sampleSeconds(series: Series, durationS: number | null): number[] {
  return series.map(([t], i) => {
    const end = Math.min(series[i + 1]?.[0] ?? Number.POSITIVE_INFINITY, t + HR_SAMPLE_MAX_S, durationS ?? Number.POSITIVE_INFINITY);
    return Math.max(0, end - t);
  });
}

/** Seconds in each CARDIO_ZONES entry, in its order, from the samples (`sampleSeconds`). */
export function timeInZones(series: Series, durationS: number | null, maxHr: number): number[] {
  const zones = CARDIO_ZONES.map(() => 0);
  const seconds = sampleSeconds(series, durationS);
  series.forEach(([, bpm], i) => {
    const z = zoneOf(bpm, maxHr);
    zones[z] = (zones[z] ?? 0) + (seconds[i] ?? 0);
  });
  return zones;
}

/** Workout time split into the heart rate zones: one workout's (`workoutZones`) or several added up. */
export type ZoneTime = {
  /** Seconds in each CARDIO_ZONES entry, in its order, with its lower bound; null when no max heart rate is set. */
  zones: { from: number; seconds: number }[] | null;
  /** Workout time no heart-rate sample covers: a workout without samples, and what samples leave uncovered. */
  noHeartRateS: number;
  /** Every counted second: the zones' seconds plus noHeartRateS. */
  totalS: number;
};

/**
 * One workout's time in each zone (`timeInZones`) against the max heart rate of its day (`maxHrOn`).
 * Its duration its samples do not cover, all of it when it has none, is time without heart rate; a
 * workout with neither duration nor samples adds nothing. Without a max heart rate no sample can be
 * placed in a zone, so only a workout without samples counts, as time without heart rate.
 */
export function workoutZones(
  w: { startedAt: string; durationS: number | null; hrSeries: Series | null },
  maxHeartRate: MaxHeartRate | null,
): ZoneTime {
  const series = w.hrSeries ?? [];
  const durationS = w.durationS ?? 0;
  const maxHr = maxHrOn(maxHeartRate, localDate(new Date(w.startedAt)));
  if (maxHr === null) {
    const noHeartRateS = series.length > 0 ? 0 : durationS;
    return { zones: null, noHeartRateS, totalS: noHeartRateS };
  }
  const seconds = timeInZones(series, w.durationS, maxHr);
  const zonedS = seconds.reduce((a, b) => a + b, 0);
  const noHeartRateS = Math.max(0, durationS - zonedS);
  return { zones: CARDIO_ZONES.map((z, i) => ({ from: z.from, seconds: seconds[i] ?? 0 })), noHeartRateS, totalS: zonedS + noHeartRateS };
}
