/**
 * Tonal's effort zones and every threshold that reads them, in one place (engineering.md: constants
 * in one place). The Movements page's effort figures use them today; Phase 8's insights import the same.
 */

/** A set's effort zone, from Tonal's estimate of reps left in it (reps in reserve). */
export type EffortZone = 'easy' | 'optimal' | 'max';

/** Reps in reserve from which a set is easy (inclusive). PRD Phase 7. */
export const EASY_MIN_RIR = 4;
/** Reps in reserve from which a set is optimal (inclusive); below it the set is max. */
export const OPTIMAL_MIN_RIR = 1;
/** Share of easy sets (inclusive) from which a movement has room to push. Phase 8's insights use the same. */
export const ROOM_TO_PUSH_SHARE = 0.6;
/** Days of Tonal sets the Movements page's effort figures cover, today included. */
export const EFFORT_WINDOW_DAYS = 30;

/** The one rule for a set's zone; a negative estimate is max. */
export function zoneOf(repsInReserve: number): EffortZone {
  return repsInReserve >= EASY_MIN_RIR ? 'easy' : repsInReserve >= OPTIMAL_MIN_RIR ? 'optimal' : 'max';
}

/** Whether a movement with `easy` of `sets` sets in the easy zone has room to push. */
export const hasRoomToPush = (easy: number, sets: number): boolean => sets > 0 && easy / sets >= ROOM_TO_PUSH_SHARE;
