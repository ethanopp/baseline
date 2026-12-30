/**
 * Every per-set key confirmed on the owner's real Tonal data, names only (no values): the full key
 * list of 2026-12-27 recorded in issue #141, the names checked in issue #81, and `duration`, which the
 * owner found on 8,937 of 9,302 sets on 2026-12-30 (issue #171). The reader
 * (`SET_FIELDS` in `tonal.ts`) may read only these; a test fails otherwise. When the field note's
 * "every key any set has" query is run again, replace this list with its output.
 */
export const REAL_TONAL_SET_KEYS = [
  'movementId',
  'repCount',
  'oneRepMax',
  'prescribedReps',
  'warmUp',
  'repsInReserve',
  'rom',
  'maxConPower',
  'totalConcentricWork',
  'weightControlMode',
  'inconsistencyScore',
  'avgWeight',
  'baseWeight',
  'minWeight',
  'maxWeight',
  'volume',
  'totalVolume',
  'totalOnMachineVolume',
  'duration',
] as const;
