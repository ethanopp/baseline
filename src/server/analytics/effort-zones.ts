/**
 * Tonal's effort zones and every threshold that reads them, in one place (engineering.md: constants
 * in one place). The Effort by movement section uses them today; Phase 8's insights import the same.
 */

/**
 * Per-set effort (percent of capacity) from which a set counts as high effort: the start of the
 * max zone (PRD Phase 7). The workout sheet marks such sets amber. A first draft, to tune on real data.
 */
export const HIGH_EFFORT_PCT = 80;

/** A set's effort zone, from Tonal's estimate of reps left in it (reps in reserve). */
export type EffortZone = 'easy' | 'optimal' | 'max';

/** Reps in reserve from which a set is easy (inclusive). PRD Phase 7. */
export const EASY_MIN_RIR = 4;
/** Reps in reserve from which a set is optimal (inclusive); below it the set is max. */
export const OPTIMAL_MIN_RIR = 1;
/** Share of easy sets (inclusive) from which a movement has room to push. Phase 8's insights use the same. */
export const ROOM_TO_PUSH_SHARE = 0.6;
/** Days of Tonal sets the Effort by movement section covers, today included. */
export const EFFORT_WINDOW_DAYS = 30;
/** Rows the Effort by movement section shows before "Show all". */
export const EFFORT_VISIBLE_ROWS = 8;

/** The one rule for a set's zone; a negative estimate is max. */
export function zoneOf(repsInReserve: number): EffortZone {
  return repsInReserve >= EASY_MIN_RIR ? 'easy' : repsInReserve >= OPTIMAL_MIN_RIR ? 'optimal' : 'max';
}

/** Whether a movement with `easy` of `sets` sets in the easy zone has room to push. */
export const hasRoomToPush = (easy: number, sets: number): boolean => sets > 0 && easy / sets >= ROOM_TO_PUSH_SHARE;
