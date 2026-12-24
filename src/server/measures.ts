import type { Database } from 'bun:sqlite';

/** Withings measure type for weight; values are stored as received, value × 10^unit kg. */
const WEIGHT_TYPE = 1;

export type WeightReading = { source: string; measuredAt: string; kg: number };

/** The latest weight readings, newest first. */
export function latestWeights(db: Database, limit: number): WeightReading[] {
  return db
    .query<{ source: string; measured_at: string; value: number; unit: number }, [number, number]>(
      `SELECT source, measured_at, value, unit FROM body_measures
       WHERE type = ? ORDER BY measured_at DESC LIMIT ?`,
    )
    .all(WEIGHT_TYPE, limit)
    .map((r) => ({ source: r.source, measuredAt: r.measured_at, kg: r.value * 10 ** r.unit }));
}
