// Plain data with no imports, so the web can import the muscle list and workout-types.ts can build on it.

/**
 * The key a vendor's name is looked up by, in this table and the activity table
 * (workout-types.ts): lowercase letters and digits only, so `Strength Training`,
 * `strength_training` and `strengthTraining` are one key.
 */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The one list of muscles the app knows, in display order. `MuscleId` is derived from it; the
 * soreness figure (web/MuscleMap.tsx, which also owns where each is drawn), the activity loads
 * and Tonal's movement names all use these ids. A draft, to correct from what real movement data names.
 */
export const MUSCLES = [
  { id: 'chest', label: 'Chest' },
  { id: 'shoulders', label: 'Shoulders' },
  { id: 'biceps', label: 'Biceps' },
  { id: 'triceps', label: 'Triceps' },
  { id: 'forearms', label: 'Forearms' },
  { id: 'abs', label: 'Abs' },
  { id: 'obliques', label: 'Obliques' },
  { id: 'quads', label: 'Quads' },
  { id: 'adductors', label: 'Adductors' },
  { id: 'traps', label: 'Traps' },
  { id: 'lats', label: 'Lats' },
  { id: 'lowerBack', label: 'Lower back' },
  { id: 'glutes', label: 'Glutes' },
  { id: 'hamstrings', label: 'Hamstrings' },
  { id: 'calves', label: 'Calves' },
] as const satisfies readonly { id: string; label: string }[];

export type MuscleId = (typeof MUSCLES)[number]['id'];

/** Every muscle id, in order: what a whole-body activity loads. */
export const ALL_MUSCLES: readonly MuscleId[] = MUSCLES.map((m) => m.id);

/**
 * What a vendor's muscle name means, keyed like the activity table (lowercase letters and digits
 * only). Each id's own normalized name also matches. A draft: names real data shows are added here.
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
  adductor: 'adductors',
  innerthighs: 'adductors',
  trapezius: 'traps',
  back: 'lats',
  upperback: 'lats',
  latissimusdorsi: 'lats',
  lowerback: 'lowerBack',
  glute: 'glutes',
  hamstring: 'hamstrings',
  hams: 'hamstrings',
  calf: 'calves',
};

const BY_NAME: Readonly<Record<string, MuscleId>> = {
  ...Object.fromEntries(MUSCLES.map((m) => [nameKey(m.id), m.id])),
  ...ALIASES,
};

/** The muscle a vendor's muscle name means, whatever its spelling; null for a name not listed. */
export function muscleOf(name: string): MuscleId | null {
  return BY_NAME[nameKey(name)] ?? null;
}
