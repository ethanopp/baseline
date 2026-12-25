/**
 * The one table of what type of workout each activity is. Every source's normalizer (Oura now,
 * Tonal and Peloton later) and Phase 6's same-kind check read it. A draft: correct it from the
 * kinds real data shows (`SELECT DISTINCT kind FROM workout_summaries`).
 */
/** The one list of workout types, in display order; `WorkoutType` is derived from it. */
export const WORKOUT_TYPES = ['strength', 'cardio', 'other'] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

/** Keys are normalized: lowercase letters and digits only. Anything not listed is `other`. */
const TYPES: Readonly<Record<string, WorkoutType>> = {
  strengthtraining: 'strength',
  weightlifting: 'strength',
  weights: 'strength',
  functionaltraining: 'strength',
  crosstraining: 'strength',
  crossfit: 'strength',
  bodyweight: 'strength',

  running: 'cardio',
  treadmillrunning: 'cardio',
  walking: 'cardio',
  cycling: 'cardio',
  indoorcycling: 'cardio',
  mountainbiking: 'cardio',
  hiking: 'cardio',
  swimming: 'cardio',
  rowing: 'cardio',
  elliptical: 'cardio',
  hiit: 'cardio',
  stairclimbing: 'cardio',
  stairmaster: 'cardio',
  crosscountryskiing: 'cardio',
  dancing: 'cardio',
  boxing: 'cardio',
  jumpingrope: 'cardio',
};

export function workoutType(kind: string): WorkoutType {
  return TYPES[kind.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? 'other';
}
