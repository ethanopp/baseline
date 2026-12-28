import { ALL_MUSCLES, type MuscleId, musclesInTitle, nameKey } from './muscles';

/**
 * The one table of activities: what type of workout each is, which muscles it loads and which
 * Cardio filter family (CARDIO_FAMILIES) a cardio one is in. Every
 * source's normalizer, the soreness map (analytics/muscles.ts) and merging's same-kind check
 * (analytics/merge.ts) read it. A draft: correct it from the kinds real data shows (`SELECT DISTINCT kind FROM
 * workout_summaries`), and tune the loads on real data.
 */
/** The one list of workout types, in display order; `WorkoutType` is derived from it. */
export const WORKOUT_TYPES = ['strength', 'cardio', 'warmup', 'other'] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

/** How each workout type reads on screen. */
export const TYPE_LABELS: Readonly<Record<WorkoutType, string>> = {
  strength: 'Strength',
  cardio: 'Cardio',
  warmup: 'Warm-up & cool-down',
  other: 'Other',
};

/** A class title that says warm up or cool down ('Pre-Ride Warm Up', 'Post-Run Cool-Down', 'Cooldown'). */
export const WARM_UP_TITLE = /\b(warm[\s-]?up|cool[\s-]?down)\b/i;

/** Settings' Workout types key of the warm-up and cool-down entry, which holds every 'warmup' record. */
export const WARM_UP_KEY = nameKey(TYPE_LABELS.warmup);

/** Workout types entries that start unticked: they count only once the person ticks them. */
export const UNTICKED_BY_DEFAULT: readonly string[] = [WARM_UP_KEY];

/**
 * The cardio families the Cardio page's filter offers, in its order: one per kind of moving a
 * person picks between. A cardio activity belongs to at most one (`family` in ACTIVITIES); the rest
 * (a row, a bootcamp) show only under All.
 */
export const CARDIO_FAMILIES = [
  { id: 'run', label: 'Run' },
  { id: 'walk', label: 'Walk' },
  { id: 'bike', label: 'Bike' },
] as const;
export type CardioFamily = (typeof CARDIO_FAMILIES)[number]['id'];

type Activity = { type: WorkoutType; loads: readonly MuscleId[]; family?: CardioFamily };

const LEGS: readonly MuscleId[] = ['quads', 'hamstrings', 'glutes', 'calves'];
const RIDE: readonly MuscleId[] = ['quads', 'glutes', 'calves'];
const ROW: readonly MuscleId[] = ['back', 'quads', 'glutes', 'hamstrings', 'biceps'];
const HIIT: readonly MuscleId[] = ['quads', 'glutes', 'hamstrings', 'calves', 'abs', 'shoulders'];
const strength: Activity = { type: 'strength', loads: ALL_MUSCLES };
const cardio = (loads: readonly MuscleId[], family?: CardioFamily): Activity => ({ type: 'cardio', loads, family });

/** Keys are `nameKey`s. Anything not listed is `other` and loads no muscles. */
const ACTIVITIES: Readonly<Record<string, Activity>> = {
  strengthtraining: strength,
  weightlifting: strength,
  weights: strength,
  functionaltraining: strength,
  crosstraining: strength,
  crossfit: strength,
  bodyweight: strength,
  // Peloton's discipline slug; the class title then names the muscles.
  strength: strength,

  running: cardio(LEGS, 'run'),
  treadmillrunning: cardio(LEGS, 'run'),
  walking: cardio(LEGS, 'walk'),
  hiking: cardio(LEGS, 'walk'),
  stairclimbing: cardio(LEGS),
  stairmaster: cardio(LEGS),
  elliptical: cardio(LEGS),
  cycling: cardio(RIDE, 'bike'),
  indoorcycling: cardio(RIDE, 'bike'),
  mountainbiking: cardio(RIDE, 'bike'),
  rowing: cardio(ROW),
  swimming: cardio(['shoulders', 'back', 'triceps', 'abs']),
  hiit: cardio(HIIT),
  crosscountryskiing: cardio(['quads', 'glutes', 'hamstrings', 'back', 'triceps', 'abs']),
  dancing: cardio(['quads', 'glutes', 'calves']),
  boxing: cardio(['shoulders', 'chest', 'triceps', 'abs', 'obliques', 'calves']),
  jumpingrope: cardio(['calves', 'quads', 'shoulders', 'forearms']),
  // Peloton's discipline slugs: the Row (caesar), and its bootcamps and cardio classes.
  caesar: cardio(ROW),
  caesarbootcamp: cardio(ROW),
  bikebootcamp: cardio(HIIT),
  circuit: cardio(HIIT),
  cardio: cardio(HIIT),
};

/** A workout's type: 'warmup' when its title says warm up or cool down, else its activity's. */
export function workoutType(kind: string, title?: string | null): WorkoutType {
  if (title && WARM_UP_TITLE.test(title)) return 'warmup';
  return ACTIVITIES[nameKey(kind)]?.type ?? 'other';
}

/** A cardio workout's family (CARDIO_FAMILIES) from its kind; null for a kind in none. */
export function cardioFamily(kind: string): CardioFamily | null {
  return ACTIVITIES[nameKey(kind)]?.family ?? null;
}

/**
 * Which entry of Settings' Workout types a record belongs to: the warm-up entry for a 'warmup'
 * record, else its kind's `nameKey`. The one owner of that rule.
 */
export function kindKey(kind: string, type: string): string {
  return type === 'warmup' ? WARM_UP_KEY : nameKey(kind);
}

/**
 * The muscles a workout loads, and whether its title decided them: for a strength workout, those
 * its title names (muscles.ts TITLE_WORDS), else the activity's, so only a strength title with no
 * clue loads every muscle; none for an activity not listed.
 */
export function muscleLoads(kind: string, title?: string | null): { from: 'title' | 'activity'; muscles: readonly MuscleId[] } {
  const activity = ACTIVITIES[nameKey(kind)];
  if (!activity) return { from: 'activity', muscles: [] };
  if (activity.type === 'strength' && title) {
    const named = musclesInTitle(title);
    if (named.length > 0) return { from: 'title', muscles: named };
  }
  return { from: 'activity', muscles: activity.loads };
}

/**
 * Words a source uses that are not the plain word an owner reads, by lowercase word: Peloton's
 * code name for its Row, and acronyms. Display only; matching is `nameKey` and ACTIVITIES.
 */
const KIND_WORDS: Readonly<Record<string, string>> = {
  caesar: 'Row',
  hiit: 'HIIT',
};

/**
 * A source's raw activity value as Title Case words, for display only: `strengthTraining` and
 * `strength_training` read `Strength Training`. A word in `KIND_WORDS` reads as listed there, so
 * `caesar_bootcamp` reads `Row Bootcamp` and `hiit` reads `HIIT`. Every other word has its first
 * letter raised and the rest kept, so an acronym such as `HIIT` survives. Never used for matching;
 * that is `nameKey`.
 */
export function kindLabel(kind: string): string {
  return kind
    .replace(/[_-]/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => KIND_WORDS[word.toLowerCase()] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * The one name a workout is shown by: a source's own title as received, else its activity's
 * `kindLabel`. A name that only repeats the activity counts as none, since Oura stores the raw
 * activity as the name of an unlabelled workout.
 */
export function displayName(name: string | null, kind: string): string {
  return name === null || name === kind ? kindLabel(kind) : name;
}
