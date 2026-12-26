/**
 * When workouts recorded by different sources are one session (merge.ts). Drafts, to tune on real
 * data.
 *
 * - `minOverlapOfShorter`: two records of the same kind of activity merge when they overlap by at
 *   least this share of the shorter one. Back to back (no overlap) never merges.
 * - `importedMatchS`: a record its source marks as an imported copy merges with another source's
 *   record whose start and end are each within this many seconds, whatever the activity names say.
 *   The owner's Peloton imports match their Oura originals within 2 seconds.
 * - `handMergeWithinH`: a workout's sheet offers to merge it by hand with workouts of other sources
 *   starting within this many hours of it.
 */
export const MERGE_RULES = { minOverlapOfShorter: 0.5, importedMatchS: 5, handMergeWithinH: 12 } as const;
