import type { Database } from 'bun:sqlite';
import type { SourceId } from '../sources';
import { type TonalSet, readTonalActivity } from '../sources/tonal';

/** One Tonal workout as Tonal stored it, read through tonal.ts' reader. Weights in kg. */
export type TonalActivity = {
  /** The raw record's key, which is also the common workout record's vendor id. */
  vendorId: string;
  /** Which workout (catalogue or the person's own) this was a session of; null when Tonal gave none. */
  workoutId: string | null;
  /** Epoch ms. */
  start: number;
  durationS: number | null;
  volumeKg: number | null;
  sets: TonalSet[];
};

/**
 * Every stored Tonal workout activity, oldest first; none when Tonal is not connected. The one
 * place a view loads Tonal's raw activities, for what the common tables do not keep (per-set
 * effort, mode, range of motion and so on). An activity with no usable start is left out, as the
 * normalizer leaves it out.
 */
export function tonalActivities(db: Database, connected: readonly SourceId[]): TonalActivity[] {
  if (!connected.includes('tonal')) return [];
  return db
    .query<{ payload: string }, []>(`SELECT payload FROM raw_records WHERE source = 'tonal' AND kind = 'workout_activity'`)
    .all()
    .map((r) => readTonalActivity(JSON.parse(r.payload) as Record<string, unknown>))
    .filter((a) => !Number.isNaN(a.start))
    .map((a) => ({ vendorId: a.id, workoutId: a.workoutId, start: a.start, durationS: a.durationS, volumeKg: a.volumeKg, sets: a.sets }))
    .sort((x, y) => x.start - y.start || x.vendorId.localeCompare(y.vendorId));
}
