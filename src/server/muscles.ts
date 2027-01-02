// Plain data with no imports, so the web can import the muscle list and workout-types.ts can build on it.

/**
 * The key a vendor's name is looked up by, in this table and the activity table
 * (workout-types.ts): lowercase letters and digits only, so `Strength Training`,
 * `strength_training` and `strengthTraining` are one key.
 */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** A body region: what the Strength page's filter narrows to. */
export type Region = 'upper' | 'lower' | 'core';

/** The Strength page filter's choices, in display order, after All. */
export const BODY_REGIONS = [
  { id: 'upper', label: 'Upper' },
  { id: 'lower', label: 'Lower' },
  { id: 'core', label: 'Core' },
] as const satisfies readonly { id: Region; label: string }[];

/** The region a `?region=` value names; null (every region) for anything else. */
export function bodyRegion(value: string | null | undefined): Region | null {
  return BODY_REGIONS.find((r) => r.id === value)?.id ?? null;
}

/**
 * The one list of muscles the app knows, in display order: Tonal's twelve and no others; every
 * other name from any source maps into one of them through ALIASES or the owner's choice, on read
 * (`muscleOf`). `MuscleId` is derived from it; the soreness figure (web/MuscleMap.tsx; where each
 * is drawn is web/BodyFigure.tsx) and the activity loads use these ids. Each belongs to one body
 * region, the one place region membership is decided (`regionOf`, `musclesIn`, `movementRegion`).
 */
export const MUSCLES = [
  { id: 'chest', label: 'Chest', region: 'upper' },
  { id: 'shoulders', label: 'Shoulders', region: 'upper' },
  { id: 'biceps', label: 'Biceps', region: 'upper' },
  { id: 'triceps', label: 'Triceps', region: 'upper' },
  { id: 'forearms', label: 'Forearms', region: 'upper' },
  { id: 'abs', label: 'Abs', region: 'core' },
  { id: 'obliques', label: 'Obliques', region: 'core' },
  { id: 'quads', label: 'Quads', region: 'lower' },
  { id: 'back', label: 'Back', region: 'upper' },
  { id: 'glutes', label: 'Glutes', region: 'lower' },
  { id: 'hamstrings', label: 'Hamstrings', region: 'lower' },
  { id: 'calves', label: 'Calves', region: 'lower' },
] as const satisfies readonly { id: string; label: string; region: Region }[];

export type MuscleId = (typeof MUSCLES)[number]['id'];

/** Every muscle id, in order: what a whole-body activity loads. */
export const ALL_MUSCLES: readonly MuscleId[] = MUSCLES.map((m) => m.id);

const REGION_OF: Readonly<Record<MuscleId, Region>> = Object.fromEntries(MUSCLES.map((m) => [m.id, m.region])) as Record<
  MuscleId,
  Region
>;

/** The body region a muscle belongs to. */
export function regionOf(id: MuscleId): Region {
  return REGION_OF[id];
}

/** A region's muscles, in MUSCLES order. */
export function musclesIn(region: Region): MuscleId[] {
  return MUSCLES.filter((m) => m.region === region).map((m) => m.id);
}

/**
 * The shipped mapping: what a vendor's muscle name means, keyed like the activity table (lowercase
 * letters and digits only). Each id's own normalized name also matches. The owner's overrides live
 * in the `muscleNames` setting and win over it (`muscleChoiceOf`).
 */
const ALIASES: Readonly<Record<string, MuscleId>> = {
  pecs: 'chest',
  pectorals: 'chest',
  delts: 'shoulders',
  deltoids: 'shoulders',
  bicep: 'biceps',
  tricep: 'triceps',
  forearm: 'forearms',
  core: 'abs',
  abdominals: 'abs',
  oblique: 'obliques',
  quadriceps: 'quads',
  quad: 'quads',
  // One Back muscle, as Tonal reports it. The old ids (traps, lats, lowerBack) stay here so sets
  // stored with them before the change still read as back.
  trapezius: 'back',
  traps: 'back',
  lats: 'back',
  latissimusdorsi: 'back',
  upperback: 'back',
  lowerback: 'back',
  rhomboids: 'back',
  // Peloton's class muscle scores name these (docs/peloton-strength-note.md).
  lowback: 'back',
  midback: 'back',
  // Peloton's `hips` is hip-dominant and abduction work (bridges, thrusts, lateral moves): glute work.
  hips: 'glutes',
  // Tonal has no adductors or abductors: inner and outer thigh work is glute work, and sets or
  // shares stored with `adductors` before the change read as glutes.
  adductor: 'glutes',
  adductors: 'glutes',
  abductor: 'glutes',
  abductors: 'glutes',
  innerthighs: 'glutes',
  glute: 'glutes',
  hamstring: 'hamstrings',
  hams: 'hamstrings',
  calf: 'calves',
};

const BY_NAME: Readonly<Record<string, MuscleId>> = {
  ...Object.fromEntries(MUSCLES.map((m) => [nameKey(m.id), m.id])),
  ...ALIASES,
};

/** What a muscle name counts toward: one of the twelve, or nothing when the owner ignores it. */
export type MuscleChoice = MuscleId | 'ignore';

/**
 * The owner's choices for source muscle names, keyed by `nameKey`: only where they differ from the
 * shipped mapping (`withChoice`), so later fixes to the shipped mapping still reach the owner.
 */
export type MuscleNames = Readonly<Record<string, MuscleChoice>>;

/** A source's muscle names as it reported them, each with its weight (Peloton's class muscle scores). */
export type ReportedMuscles = Record<string, number>;

/**
 * The one place a source's muscle name is resolved: the owner's choice for it, else the shipped
 * mapping; null for a name neither knows, which is then not counted.
 */
export function muscleChoiceOf(name: string, owner: MuscleNames): MuscleChoice | null {
  const key = nameKey(name);
  return (Object.hasOwn(owner, key) ? owner[key] : undefined) ?? BY_NAME[key] ?? null;
}

/** The muscle a source's muscle name counts toward, whatever its spelling; null for an unknown or ignored name. */
export function muscleOf(name: string, owner: MuscleNames): MuscleId | null {
  const choice = muscleChoiceOf(name, owner);
  return choice === 'ignore' ? null : choice;
}

/**
 * The region a movement belongs to: its first listed muscle's (`muscleOf`, with the owner's
 * choices); later names are not read. Null when it lists none or its first is unknown or ignored.
 */
export function movementRegion(names: readonly string[], owner: MuscleNames): Region | null {
  const first = names[0] === undefined ? null : muscleOf(names[0], owner);
  return first === null ? null : regionOf(first);
}

/** The owner's choices with `name` set to `choice`; a choice equal to the shipped mapping is not stored. */
export function withChoice(owner: MuscleNames, name: string, choice: MuscleChoice): MuscleNames {
  const key = nameKey(name);
  const { [key]: _, ...rest } = owner;
  return choice === muscleOf(name, {}) ? rest : { ...rest, [key]: choice };
}

/** The share of a workout each muscle took; the shares sum to 1. */
export type MuscleShares = Partial<Record<MuscleId, number>>;

/**
 * Shares from a source's weighted muscle names (Peloton's class muscle scores): each name read by
 * `muscleOf` with the owner's choices, so names meaning one muscle add up (low_back, mid_back,
 * traps and lats are all back); unknown or ignored names and weights of 0 or less are dropped.
 * Null when nothing is left.
 */
export function sharesOf(named: readonly { name: string; weight: number }[], owner: MuscleNames): MuscleShares | null {
  const weights = new Map<MuscleId, number>();
  for (const { name, weight } of named) {
    const m = muscleOf(name, owner);
    if (m && weight > 0) weights.set(m, (weights.get(m) ?? 0) + weight);
  }
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return Object.fromEntries([...weights].map(([m, w]) => [m, w / total])) as MuscleShares;
}

const ARMS: readonly MuscleId[] = ['biceps', 'triceps', 'forearms'];

/**
 * The one table of words in a workout's title that name the muscles it trains, keyed by
 * `nameKey`; a muscle's own name and its aliases count too. Read by `musclesInTitle` for a
 * strength workout with neither recorded sets nor reported muscle shares. Checked against the
 * Peloton class titles in docs/peloton-strength-note.md: Barre is lower body and abs; Bodyweight,
 * Kettlebell, Total Strength, Strength for Sport and Strength Warm Up name no region, so they are
 * left out on purpose and such a class loads every muscle, as Full Body does (a warm-up's short
 * duration keeps its estimate small, and 'Upper Body Warm Up' maps by its region).
 */
const TITLE_WORDS: Readonly<Record<string, readonly MuscleId[]>> = {
  upperbody: musclesIn('upper'),
  lowerbody: musclesIn('lower'),
  legs: musclesIn('lower'),
  leg: musclesIn('lower'),
  push: ['chest', 'shoulders', 'triceps'],
  pull: ['back', 'biceps', 'forearms'],
  core: musclesIn('core'),
  arms: ARMS,
  arm: ARMS,
  barre: [...musclesIn('lower'), 'abs'],
  fullbody: ALL_MUSCLES,
  totalbody: ALL_MUSCLES,
};

/** What one title word, or two read as one ('Upper Body', 'Lower Back'), names; null for no clue. */
const wordMuscles = (key: string): readonly MuscleId[] | null => {
  const muscles = TITLE_WORDS[key];
  if (muscles) return muscles;
  const muscle = BY_NAME[key];
  return muscle ? [muscle] : null;
};

/**
 * The muscles a workout's title names, in MUSCLES order: every word from TITLE_WORDS or a muscle's
 * name, combined ('Upper Body Push', 'Core & Arms'). A pair of words is tried before each word on
 * its own, so 'Lower Back' is back, not lower body. Empty when the title has no clue.
 */
export function musclesInTitle(title: string): MuscleId[] {
  const words = title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const found = new Set<MuscleId>();
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    const pair = i + 1 < words.length ? wordMuscles(word + words[i + 1]) : null;
    if (pair) i++;
    for (const m of pair ?? wordMuscles(word) ?? []) found.add(m);
  }
  return ALL_MUSCLES.filter((m) => found.has(m));
}
