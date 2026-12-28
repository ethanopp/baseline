/**
 * The cardio effort chart's heart-rate score, in one place (engineering.md: constants in one place).
 * It is Peloton's Strive Score formula: points per minute by heart-rate zone, the zones fractions of
 * max heart rate as Peloton publishes them (https://www.onepeloton.com/blog/strive-score). Checked on
 * 60 of the owner's scored Peloton workouts: the formula on Peloton's own heart-rate graph matches
 * Peloton's score within 0.06 (rounding). The muscle map's zones (muscle-load.ts) are a separate scale.
 */

/**
 * Peloton's five heart-rate zones: each one's lower bound, a fraction of max heart rate (inclusive:
 * exactly 65% is the second zone, exactly 95% the fifth), and its points per minute. Zones 4
 * (85–95%) and 5 (95%+) both earn 2.4. The Cardio page's Heart rate zones card shows time in each
 * entry, so this is the one table of zone bounds for both.
 */
export const CARDIO_ZONES = [
  { from: 0, perMinute: 0.3 },
  { from: 0.65, perMinute: 0.6 },
  { from: 0.75, perMinute: 1.2 },
  { from: 0.85, perMinute: 2.4 },
  { from: 0.95, perMinute: 2.4 },
] as const;

/**
 * The longest time one heart-rate sample stands for, in seconds; a longer gap to the next sample is
 * not filled. Peloton's graph samples every 5 s, so it never reaches this; Oura's samples may be
 * sparser. A draft, to confirm on real data (docs/peloton-field-note.md).
 */
export const HR_SAMPLE_MAX_S = 60;

type Series = readonly (readonly [number, number])[];

/** The index in CARDIO_ZONES of the highest zone whose lower bound `bpm` reaches. */
export function zoneOf(bpm: number, maxHr: number): number {
  const share = bpm / maxHr;
  let zone = 0;
  CARDIO_ZONES.forEach((z, i) => {
    if (share >= z.from) zone = i;
  });
  return zone;
}

/** Points per minute at `bpm`: the rate of its zone. */
export function pointsPerMinute(bpm: number, maxHr: number): number {
  return CARDIO_ZONES[zoneOf(bpm, maxHr)]?.perMinute ?? CARDIO_ZONES[0].perMinute;
}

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

/** A workout's score from its heart-rate samples (`sampleSeconds` at each one's zone rate); null without samples. */
export function heartRateEffort(series: Series, durationS: number | null, maxHr: number): number | null {
  if (series.length === 0) return null;
  const seconds = sampleSeconds(series, durationS);
  let points = 0;
  series.forEach(([, bpm], i) => {
    points += ((seconds[i] ?? 0) / 60) * pointsPerMinute(bpm, maxHr);
  });
  return points;
}

/** Seconds in each CARDIO_ZONES entry, in its order, from the samples (`sampleSeconds`). */
export function timeInZones(series: Series, durationS: number | null, maxHr: number): number[] {
  const zones = CARDIO_ZONES.map(() => 0);
  const seconds = sampleSeconds(series, durationS);
  series.forEach(([, bpm], i) => {
    const z = zoneOf(bpm, maxHr);
    zones[z] = (zones[z] ?? 0) + (seconds[i] ?? 0);
  });
  return zones;
}
