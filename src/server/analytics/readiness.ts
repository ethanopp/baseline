import type { Database } from 'bun:sqlite';
import { MUSCLES, type MuscleId, muscleOf } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { type Level, READINESS_MAX_AGE_MS, readinessLevelOf } from './muscle-load';

/** The one source whose muscle readiness Baseline reads (docs/tonal-field-note.md). */
export const READINESS_SOURCE: SourceId = 'tonal';

export type MuscleReadinessView = {
  /** When Tonal was asked: the latest `read_at` of its stored rows. */
  readAt: string;
  /** The reading is older than READINESS_MAX_AGE_MS, so it is no longer trusted. */
  stale: boolean;
  /** All eleven muscles in MUSCLES order; a muscle with no reading has null score and level. */
  muscles: { id: MuscleId; label: string; score: number | null; level: Level | null }[];
  /** Tonal's names that are unknown or the owner ignores, as Tonal named them. */
  notCounted: { name: string; score: number }[];
};

/**
 * Tonal's stored muscle readiness, read into Baseline's eleven muscles through `muscleOf` with the
 * owner's choices; null when none is stored. Two names meaning one muscle keep the lower score, the
 * cautious reading. The one reader of muscle_readiness.
 */
export function muscleReadiness(db: Database, now: Date): MuscleReadinessView | null {
  const rows = db
    .query<{ muscle: string; score: number; read_at: string }, [string]>(
      'SELECT muscle, score, read_at FROM muscle_readiness WHERE source = ? ORDER BY muscle',
    )
    .all(READINESS_SOURCE);
  if (rows.length === 0) return null;
  const owner = readSettings(db).muscleNames;
  const scores = new Map<MuscleId, number>();
  const notCounted: MuscleReadinessView['notCounted'] = [];
  for (const r of rows) {
    const id = muscleOf(r.muscle, owner);
    if (id === null) notCounted.push({ name: r.muscle, score: r.score });
    else scores.set(id, Math.min(r.score, scores.get(id) ?? r.score));
  }
  const readAt = rows.reduce((latest, r) => (r.read_at > latest ? r.read_at : latest), rows[0]?.read_at ?? '');
  return {
    readAt,
    stale: now.getTime() - Date.parse(readAt) > READINESS_MAX_AGE_MS,
    muscles: MUSCLES.map(({ id, label }) => {
      const score = scores.get(id) ?? null;
      return { id, label, score, level: score === null ? null : readinessLevelOf(score) };
    }),
    notCounted,
  };
}
