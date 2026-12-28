/**
 * The soreness map's numbers, in one place (engineering.md). Every value is a first draft, to
 * tune on the owner's real data; tests compute their expectations from these, so tuning one
 * never breaks a test.
 */
import type { Intensity } from '../db';

/** The days that count: today and the 3 server-local days before it. */
export const WINDOW_DAYS = 4;

/**
 * A muscle with more sets than `recovering` is recovering; more than `fatigued`, fatigued; else
 * fresh. Tonal's published rule: about 5 or fewer fresh, 5 to 10 recovering, more than 10 fatigued.
 */
export const LEVELS = { recovering: 5, fatigued: 10 } as const;

export type Level = 'fresh' | 'recovering' | 'fatigued';

export function levelOf(sets: number): Level {
  if (sets > LEVELS.fatigued) return 'fatigued';
  if (sets > LEVELS.recovering) return 'recovering';
  return 'fresh';
}

/**
 * Levels of a source's own muscle readiness (0 to 100, 100 recovered): at least `fresh` is fresh,
 * at least `recovering` is recovering, anything lower fatigued. Tonal publishes no cutoffs. These
 * come from the community client ts-tonal-client (https://github.com/dlwiest/ts-tonal-client,
 * examples/get-muscle-readiness.ts and its README): 80 or more "Fully Ready", 60 or more
 * "Moderately Ready", below 60 needing recovery (its 40 band is folded into fatigued here).
 * A first draft, to retune against the Tonal app.
 */
export const READINESS_LEVELS = { fresh: 80, recovering: 60 } as const;

export function readinessLevelOf(score: number): Level {
  if (score >= READINESS_LEVELS.fresh) return 'fresh';
  if (score >= READINESS_LEVELS.recovering) return 'recovering';
  return 'fatigued';
}

/**
 * A readiness reading older than this is no longer trusted. Syncs run every 6 hours by default,
 * so a day allows several missed runs.
 */
export const READINESS_MAX_AGE_MS = 24 * 3_600_000;

/** Effort points that make one set-equivalent. */
export const POINTS_PER_SET = 10;

/** The points of a moderate session of MODERATE_MINUTES: what a typical workout scores. */
export const MODERATE_POINTS = 60;

/**
 * A workout with neither effort nor heart rate scores MODERATE_POINTS for every MODERATE_MINUTES
 * of its duration (MODERATE_MINUTES when it has none), times its intensity's factor (moderate when
 * the source did not say).
 */
export const MODERATE_MINUTES = 30;

export const INTENSITY_FACTOR: Readonly<Record<Intensity, number>> = { easy: 0.5, moderate: 1, hard: 1.5 };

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
