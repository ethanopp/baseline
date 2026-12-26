import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import type { SourceId } from '../sources';
import type { TonalSet } from '../sources/tonal';
import { movementInfo } from './movements';
import { tonalActivities } from './tonal-activities';

/** The per-set table's columns, in order. A workout's table has only those some set of it reports. */
const TONAL_COLUMNS = [
  'warmUp',
  'weight',
  'reps',
  'volume',
  'oneRepMax',
  'mode',
  'effortPct',
  'repsInReserve',
  'rangeOfMotion',
  'power',
  'work',
  'consistency',
] as const;
export type TonalColumn = (typeof TONAL_COLUMNS)[number];

/** One set's row. Weights and volume in kg; a measure Tonal did not report is null, never 0. */
export type TonalSetRow = {
  warmUp: boolean | null;
  weightKg: number | null;
  reps: number | null;
  /** Shown as "done/target" in the reps column; never a column of its own. */
  targetReps: number | null;
  /** Weight × reps; null unless the set has both. */
  volumeKg: number | null;
  oneRepMaxKg: number | null;
  mode: string | null;
  effortPct: number | null;
  repsInReserve: number | null;
  rangeOfMotion: number | null;
  power: number | null;
  work: number | null;
  consistency: number | null;
};

/** The row field each column shows. */
const CELL: Record<TonalColumn, keyof TonalSetRow> = {
  warmUp: 'warmUp',
  weight: 'weightKg',
  reps: 'reps',
  volume: 'volumeKg',
  oneRepMax: 'oneRepMaxKg',
  mode: 'mode',
  effortPct: 'effortPct',
  repsInReserve: 'repsInReserve',
  rangeOfMotion: 'rangeOfMotion',
  power: 'power',
  work: 'work',
  consistency: 'consistency',
};

/** Sums of an exercise's rows; each null when no row has that measure. */
type Totals = { reps: number | null; volumeKg: number | null; work: number | null };

export type TonalExercise = {
  movementId: string;
  /** Null when Tonal gave no movement record; the screen names it by id. */
  name: string | null;
  sets: number;
  bestWeightKg: number | null;
  oneRepMaxKg: number | null;
  rows: TonalSetRow[];
  totals: Totals;
};

/** A Tonal workout's part of the workout sheet. */
export type TonalSection = {
  kind: 'tonal';
  /** This session's place among the sessions of the same Tonal workout, oldest first; null when Tonal names no workout. */
  times: { n: number; of: number } | null;
  /** The previous session of the same workout; null the first time (or when Tonal names no workout). */
  last: {
    /** The merged workout holding it, so its sheet can be opened; null when it is not listed. */
    id: string | null;
    day: string;
    volumeChangeKg: number | null;
    volumeChangePct: number | null;
  } | null;
  /** Each null when the workout has no such figure. */
  tiles: {
    durationS: number | null;
    volumeKg: number | null;
    work: number | null;
    sets: number;
    reps: number | null;
    exercises: number;
  };
  columns: TonalColumn[];
  exercises: TonalExercise[];
};

/** The sum of the values present; null when none is. */
const sum = (values: (number | null)[]): number | null => {
  const present = values.filter((v): v is number => v !== null);
  return present.length ? present.reduce((a, b) => a + b, 0) : null;
};
const max = (values: (number | null)[]): number | null => {
  const present = values.filter((v): v is number => v !== null);
  return present.length ? Math.max(...present) : null;
};

const row = (s: TonalSet): TonalSetRow => ({
  warmUp: s.warmUp,
  weightKg: s.weightKg,
  reps: s.reps,
  targetReps: s.targetReps,
  volumeKg: s.weightKg !== null && s.reps !== null ? s.weightKg * s.reps : null,
  oneRepMaxKg: s.oneRepMaxKg,
  mode: s.mode,
  effortPct: s.effortPct,
  repsInReserve: s.repsInReserve,
  rangeOfMotion: s.rangeOfMotion,
  power: s.power,
  work: s.work,
  consistency: s.consistency,
});

/**
 * The sheet's Tonal part for one Tonal activity (its vendor id): how many times the person has done
 * that workout (Tonal's `workoutId`), the change since the last time, the tiles and each exercise's
 * sets. Every set counts, warm-ups too (marked), as the normalizer counts them. `idOf` names the
 * merged workout holding a Tonal activity, so this never works out merging again. Null when Tonal
 * is not connected or has no such activity.
 */
export function tonalSection(
  db: Database,
  connected: readonly SourceId[],
  vendorId: string,
  idOf: (vendorId: string) => string | null,
): TonalSection | null {
  const all = tonalActivities(db, connected);
  const a = all.find((x) => x.vendorId === vendorId);
  if (!a) return null;
  const same = a.workoutId === null ? [] : all.filter((x) => x.workoutId === a.workoutId);
  const at = same.indexOf(a);
  const prev = at > 0 ? same[at - 1] : undefined;
  const change = prev && a.volumeKg !== null && prev.volumeKg !== null ? a.volumeKg - prev.volumeKg : null;

  const byMovement = new Map<string, TonalSetRow[]>();
  for (const s of a.sets) {
    if (s.movementId === null) continue;
    const rows = byMovement.get(s.movementId) ?? [];
    rows.push(row(s));
    byMovement.set(s.movementId, rows);
  }
  const rows = [...byMovement.values()].flat();
  const exercises = [...byMovement].map(([movementId, rs]): TonalExercise => ({
    movementId,
    name: movementInfo(db, movementId).name,
    sets: rs.length,
    bestWeightKg: max(rs.map((r) => r.weightKg)),
    oneRepMaxKg: max(rs.map((r) => r.oneRepMaxKg)),
    rows: rs,
    totals: { reps: sum(rs.map((r) => r.reps)), volumeKg: sum(rs.map((r) => r.volumeKg)), work: sum(rs.map((r) => r.work)) },
  }));
  return {
    kind: 'tonal',
    times: a.workoutId === null ? null : { n: at + 1, of: same.length },
    last: prev
      ? {
          id: idOf(prev.vendorId),
          day: localDate(new Date(prev.start)),
          volumeChangeKg: change,
          volumeChangePct: change === null || prev.volumeKg === 0 ? null : (change / (prev.volumeKg as number)) * 100,
        }
      : null,
    tiles: {
      durationS: a.durationS,
      volumeKg: a.volumeKg,
      work: sum(rows.map((r) => r.work)),
      sets: rows.length,
      reps: sum(rows.map((r) => r.reps)),
      exercises: exercises.length,
    },
    columns: TONAL_COLUMNS.filter((c) => rows.some((r) => r[CELL[c]] !== null)),
    exercises,
  };
}
