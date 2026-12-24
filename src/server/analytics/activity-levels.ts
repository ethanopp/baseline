/**
 * The activity heatmap's shading: training minutes in a day at or above which the day is shaded
 * at level 1, 2, 3 and 4. A day below the first is unshaded. First drafts, to tune on real data.
 */
export const ACTIVITY_LEVELS_MIN = [1, 30, 60, 90] as const;

export type ActivityLevel = 0 | 1 | 2 | 3 | 4;

/** How many thresholds a day's minutes meet. */
export function activityLevel(minutes: number): ActivityLevel {
  return ACTIVITY_LEVELS_MIN.filter((t) => minutes >= t).length as ActivityLevel;
}
