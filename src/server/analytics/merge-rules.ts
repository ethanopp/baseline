/**
 * When workouts recorded by different sources are one session (merge.ts). Drafts, to tune on real
 * data.
 *
 * - `minOverlapOfShorter`: two records of the same kind of activity merge when they overlap by at
 *   least this share of the shorter one. Back to back (no overlap) never merges.
 * - `importedMatchS`: a record its source marks as an imported copy merges with another source's
 *   record that starts within this many seconds of it and overlaps it by at least
 *   `minOverlapOfShorter` of the shorter, whatever the activity types or the ends.
 *   The owner's Peloton imports match their Oura originals within 2 seconds.
 * - `handMergeWithinH`: a workout's sheet offers to merge it by hand with workouts of other sources
 *   starting within this many hours of it.
 * - `restartUnderShare` and `restartWithinS`: a class record that ran less than this share of its
 *   planned length is ignored when the same source started the same class again within this many
 *   seconds of it ending (a backed-out start followed by the real one).
 * - `sameSourceMatchS`: two records of one source whose starts and ends are each within this many
 *   seconds are copies of one session, folded into one record.
 *
 * The minimum workout length is the person's (`minWorkoutMinutes` in settings.ts).
 */
export const MERGE_RULES = {
  minOverlapOfShorter: 0.5,
  importedMatchS: 5,
  handMergeWithinH: 12,
  restartUnderShare: 0.5,
  restartWithinS: 900,
  sameSourceMatchS: 60,
} as const;
