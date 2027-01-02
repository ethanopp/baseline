import { localDate } from '../db';
import type { MaxHeartRate } from '../settings';
import { sampleSeconds } from './hr-samples';
import { AGE_MAX_HR_TANAKA, maxHrOn } from './muscles';

/**
 * The heart rate zones (the Cardio page's Heart rate zones card and a workout's sheet), in one place
 * (engineering.md: constants in one place). How long each sample counts for is hr-samples.ts's
 * `sampleSeconds`, which the effort score reads too; the muscle map's zones (muscle-load.ts) are a
 * separate scale.
 */

/**
 * Oura's six heart-rate zones, 0 to 5, each by its lower bound in whole percent of max heart rate.
 * A bound is rounded down to whole bpm (`zoneBounds`) and inclusive: at max 183, 91 bpm is zone 1.
 * The one table of zone bounds.
 */
export const CARDIO_ZONES = [{ from: 0 }, { from: 50 }, { from: 60 }, { from: 70 }, { from: 80 }, { from: 90 }] as const;

/**
 * Max heart rate for the zones on `day`: as set, or AGE_MAX_HR_TANAKA from age that day rounded down
 * to whole bpm, as Oura's app does; null with neither.
 */
export function zoneMaxHrOn(setting: MaxHeartRate | null, day: string): number | null {
  return maxHrOn(setting, day, (age) => Math.floor(AGE_MAX_HR_TANAKA.base - AGE_MAX_HR_TANAKA.perYear * age));
}

/**
 * Each CARDIO_ZONES entry's lower bound in bpm, rounded down. Worked in whole numbers on purpose:
 * 70% of 170 is 119, where Math.floor(170 * 0.7) gives 118.
 */
export function zoneBounds(maxHr: number): number[] {
  return CARDIO_ZONES.map((z) => Math.floor((maxHr * z.from) / 100));
}

type Series = readonly (readonly [number, number])[];

/** The index of the highest zone whose lower bound (`zoneBounds`) `bpm` reaches. */
export function zoneOf(bpm: number, bounds: readonly number[]): number {
  let zone = 0;
  bounds.forEach((from, i) => {
    if (bpm >= from) zone = i;
  });
  return zone;
}

/** Seconds in each CARDIO_ZONES entry, in its order, from the samples (`sampleSeconds`). */
export function timeInZones(series: Series, durationS: number | null, maxHr: number): number[] {
  const bounds = zoneBounds(maxHr);
  const zones = bounds.map(() => 0);
  const seconds = sampleSeconds(series, durationS);
  series.forEach(([, bpm], i) => {
    const z = zoneOf(bpm, bounds);
    zones[z] = (zones[z] ?? 0) + (seconds[i] ?? 0);
  });
  return zones;
}

/** Workout time split into the heart rate zones: one workout's (`workoutZones`) or several added up. */
export type ZoneTime = {
  /**
   * Seconds in each CARDIO_ZONES entry, in its order, with its lower bound in bpm (`zoneBounds`;
   * zone 0's is 0, and the next zone's `from` − 1 is a zone's top); null when no max heart rate is set.
   */
  zones: { from: number; seconds: number }[] | null;
  /** Workout time no heart-rate sample covers: a workout without samples, and what samples leave uncovered. */
  noHeartRateS: number;
  /** Every counted second: the zones' seconds plus noHeartRateS. */
  totalS: number;
};

/**
 * One workout's time in each zone (`timeInZones`) against the zones' max heart rate of its day (`zoneMaxHrOn`).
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
  const maxHr = zoneMaxHrOn(maxHeartRate, localDate(new Date(w.startedAt)));
  if (maxHr === null) {
    const noHeartRateS = series.length > 0 ? 0 : durationS;
    return { zones: null, noHeartRateS, totalS: noHeartRateS };
  }
  const seconds = timeInZones(series, w.durationS, maxHr);
  const zonedS = seconds.reduce((a, b) => a + b, 0);
  const noHeartRateS = Math.max(0, durationS - zonedS);
  const zones = zoneBounds(maxHr).map((from, i) => ({ from, seconds: seconds[i] ?? 0 }));
  return { zones, noHeartRateS, totalS: zonedS + noHeartRateS };
}
