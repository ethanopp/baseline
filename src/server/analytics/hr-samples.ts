/**
 * How long each heart-rate sample counts for, and how much of a workout its samples cover: the one
 * walk over a series, read by the heart rate zones (cardio-zones.ts), the effort score
 * (cardio-effort.ts) and the merge's choice of series (merge.ts). It imports nothing, so merge.ts
 * can read it without a module cycle.
 */

/**
 * The longest time one heart-rate sample stands for, in seconds; a longer gap to the next sample is
 * not filled. Peloton's graph samples every 5 s, so it never reaches this; Oura's samples may be
 * sparser. A draft, to confirm on real data (docs/peloton-field-note.md).
 */
export const HR_SAMPLE_MAX_S = 60;

type Series = readonly (readonly [number, number])[];

/**
 * The seconds each heart-rate sample ([seconds from start, bpm], in time order as every source
 * stores them) stands for, in order. Each sample counts from its own time until the next sample, at
 * most HR_SAMPLE_MAX_S and never past `durationS`; time before the first sample is not counted.
 */
export function sampleSeconds(series: Series, durationS: number | null): number[] {
  return series.map(([t], i) => {
    const end = Math.min(series[i + 1]?.[0] ?? Number.POSITIVE_INFINITY, t + HR_SAMPLE_MAX_S, durationS ?? Number.POSITIVE_INFINITY);
    return Math.max(0, end - t);
  });
}

/** The share of a workout its samples cover (`sampleSeconds`); 0 without a duration. */
export function coverage(series: Series, durationS: number | null): number {
  if (!durationS) return 0;
  return sampleSeconds(series, durationS).reduce((a, b) => a + b, 0) / durationS;
}
