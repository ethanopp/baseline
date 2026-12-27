/**
 * The cardio effort chart's heart-rate score, in one place (engineering.md: constants in one place).
 * It is Peloton's Strive Score formula: points per minute by heart-rate zone, the zones fractions of
 * max heart rate as Peloton publishes them (https://www.onepeloton.com/blog/strive-score). Checked on
 * 60 of the owner's scored Peloton workouts: the formula on Peloton's own heart-rate graph matches
 * Peloton's score within 0.06 (rounding). The muscle map's zones (muscle-load.ts) are a separate scale.
 */

/**
 * Each zone's lower bound, a fraction of max heart rate (inclusive: exactly 65% is the second zone),
 * and its points per minute. Peloton's zones 4 (85–95%) and 5 (95%+) both earn 2.4, so one entry
 * covers 85% and up; four entries are the whole formula, not a missing fifth.
 */
export const CARDIO_ZONES = [
  { from: 0, perMinute: 0.3 },
  { from: 0.65, perMinute: 0.6 },
  { from: 0.75, perMinute: 1.2 },
  { from: 0.85, perMinute: 2.4 },
] as const;

/**
 * The longest time one heart-rate sample stands for, in seconds; a longer gap to the next sample is
 * not filled. Peloton's graph samples every 5 s, so it never reaches this; Oura's samples may be
 * sparser. A draft, to confirm on real data (docs/peloton-field-note.md).
 */
export const HR_SAMPLE_MAX_S = 60;

/** Points per minute at `bpm`: the rate of the highest zone whose lower bound it reaches. */
export function pointsPerMinute(bpm: number, maxHr: number): number {
  const share = bpm / maxHr;
  let rate: number = CARDIO_ZONES[0].perMinute;
  for (const zone of CARDIO_ZONES) if (share >= zone.from) rate = zone.perMinute;
  return rate;
}

/**
 * A workout's score from its heart-rate samples ([seconds from start, bpm]); null without samples.
 * Each sample counts from its own time until the next sample, at most HR_SAMPLE_MAX_S and never past
 * `durationS`; time before the first sample is not counted.
 */
export function heartRateEffort(
  series: readonly (readonly [number, number])[],
  durationS: number | null,
  maxHr: number,
): number | null {
  if (series.length === 0) return null;
  const sorted = [...series].sort((a, b) => a[0] - b[0]);
  let points = 0;
  sorted.forEach(([t, bpm], i) => {
    const end = Math.min(sorted[i + 1]?.[0] ?? Number.POSITIVE_INFINITY, t + HR_SAMPLE_MAX_S, durationS ?? Number.POSITIVE_INFINITY);
    points += (Math.max(0, end - t) / 60) * pointsPerMinute(bpm, maxHr);
  });
  return points;
}
