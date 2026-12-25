/**
 * The soreness map's numbers, in one place (engineering.md). Every value is a first draft, to
 * tune on the owner's real data; tests compute their expectations from these, so tuning one
 * never breaks a test.
 */

/** The days that count: today and the 3 server-local days before it. */
export const WINDOW_DAYS = 4;

/** A muscle with more sets than `light` is tinted light; more than `strong`, strong. */
export const TINTS = { light: 5, strong: 10 } as const;

export type Tint = 'none' | 'light' | 'strong';

export function tintOf(sets: number): Tint {
  if (sets > TINTS.strong) return 'strong';
  if (sets > TINTS.light) return 'light';
  return 'none';
}

/** Effort points that make one set-equivalent. */
export const POINTS_PER_SET = 10;

/** The points of a workout with nothing better to go on: a moderate session. */
export const MODERATE_POINTS = 60;

/**
 * A workout's effort is compared with the median effort of the same source's workouts in the
 * `days` before it; a typical workout scores MODERATE_POINTS. With fewer than `minWorkouts` to
 * compare with, the effort is not used.
 */
export const EFFORT_NORMAL = { days: 180, minWorkouts: 5 } as const;

/** Lower bounds of heart-rate zones 1 to 5, as a fraction of max heart rate; below zone 1 counts nothing. */
export const HR_ZONES = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

/** Points per minute in zones 1 to 5: rising with the zone. */
export const ZONE_POINTS_PER_MIN = [1, 2, 3, 4, 5] as const;

/** Max heart rate from age: this minus whole years. */
export const AGE_MAX_HR = 220;
