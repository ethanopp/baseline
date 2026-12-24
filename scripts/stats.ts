import type { Database } from 'bun:sqlite';
import { dataDir, daysUsed, openDb } from '../src/server/db';
import { type SourceStatus, sourceStatuses } from '../src/server/sources';
import { hoursSince } from '../src/server/sources/hours';

/** One source's line of the bet's output (PRD "The bet"). */
export function sourceLine(status: SourceStatus, now: Date): string {
  if (!status.connected) return `${status.id}: not connected`;
  if (status.lastSuccessfulSyncAt === null) return `${status.id}: never synced`;
  return `${status.id}: ${hoursSince(status.lastSuccessfulSyncAt, now)}h since last successful sync`;
}

export function renderStats(db: Database, now: Date = new Date()): string {
  return [`days_opened_28d: ${daysUsed(db, now)}`, ...sourceStatuses(db).map((s) => sourceLine(s, now))].join(
    '\n',
  );
}

if (import.meta.main) {
  const db = openDb(dataDir());
  console.log(renderStats(db));
  db.close();
}
