import { ALL_MUSCLES, type MuscleId, nameKey } from './muscles';

/**
 * The one table of activities: what type of workout each is and which muscles it loads. Every
 * source's normalizer, the soreness map (analytics/muscles.ts) and Phase 6's same-kind check read
 * it. A draft: correct it from the kinds real data shows (`SELECT DISTINCT kind FROM
 * workout_summaries`), and tune the loads on real data.
 */
/** The one list of workout types, in display order; `WorkoutType` is derived from it. */
export const WORKOUT_TYPES = ['strength', 'cardio', 'other'] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

type Activity = { type: WorkoutType; loads: readonly MuscleId[] };

const LEGS: readonly MuscleId[] = ['quads', 'hamstrings', 'glutes', 'calves'];
const RIDE: readonly MuscleId[] = ['quads', 'glutes', 'calves'];
const ROW: readonly MuscleId[] = ['lats', 'quads', 'glutes', 'hamstrings', 'biceps'];
const strength: Activity = { type: 'strength', loads: ALL_MUSCLES };
const cardio = (loads: readonly MuscleId[]): Activity => ({ type: 'cardio', loads });

/** Keys are `nameKey`s. Anything not listed is `other` and loads no muscles. */
const ACTIVITIES: Readonly<Record<string, Activity>> = {
  strengthtraining: strength,
  weightlifting: strength,
  weights: strength,
  functionaltraining: strength,
  crosstraining: strength,
  crossfit: strength,
  bodyweight: strength,

  running: cardio(LEGS),
  treadmillrunning: cardio(LEGS),
  walking: cardio(LEGS),
  hiking: cardio(LEGS),
  stairclimbing: cardio(LEGS),
  stairmaster: cardio(LEGS),
  elliptical: cardio(LEGS),
  cycling: cardio(RIDE),
  indoorcycling: cardio(RIDE),
  mountainbiking: cardio(RIDE),
  rowing: cardio(ROW),
  swimming: cardio(['shoulders', 'lats', 'triceps', 'abs']),
  hiit: cardio(['quads', 'glutes', 'hamstrings', 'calves', 'abs', 'shoulders']),
  crosscountryskiing: cardio(['quads', 'glutes', 'hamstrings', 'lats', 'triceps', 'abs']),
  dancing: cardio(['quads', 'glutes', 'calves']),
  boxing: cardio(['shoulders', 'chest', 'triceps', 'abs', 'obliques', 'calves']),
  jumpingrope: cardio(['calves', 'quads', 'shoulders', 'forearms']),
};

export function workoutType(kind: string): WorkoutType {
  return ACTIVITIES[nameKey(kind)]?.type ?? 'other';
}

/** The muscles an activity loads; none for an activity not listed. */
export function muscleLoads(kind: string): readonly MuscleId[] {
  return ACTIVITIES[nameKey(kind)]?.loads ?? [];
}
