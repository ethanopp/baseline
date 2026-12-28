/**
 * `bun run readiness`: prints Tonal's stored muscle readiness, each muscle's score with the level
 * the cutoffs give it and when it was read, to compare with the Tonal app. It only reads.
 */
import type { Database } from 'bun:sqlite';
import { READINESS_MAX_AGE_MS } from '../src/server/analytics/muscle-load';
import { muscleReadiness } from '../src/server/analytics/readiness';
import { dataDir, openDb } from '../src/server/db';
import { hoursSince } from '../src/server/sources/hours';

export const NO_READING =
  'no Tonal muscle readiness stored (Tonal not connected, not synced since this was added, or Tonal does not offer it)';

export function renderReadiness(db: Database, now: Date = new Date()): string {
  const r = muscleReadiness(db, now);
  if (!r) return NO_READING;
  const stale = r.stale ? `, older than ${READINESS_MAX_AGE_MS / 3_600_000}h: not trusted` : '';
  return [
    `read: ${r.readAt} (${hoursSince(r.readAt, now)}h ago)${stale}`,
    ...r.muscles.map((m) => `${m.id}: ${m.score === null ? 'no reading' : `${m.score} ${m.level}`}`),
    ...(r.notCounted.length ? [`not counted: ${r.notCounted.map((n) => `${n.name} ${n.score}`).join(', ')}`] : []),
  ].join('\n');
}

if (import.meta.main) {
  const db = openDb(dataDir());
  console.log(renderReadiness(db));
  db.close();
}
