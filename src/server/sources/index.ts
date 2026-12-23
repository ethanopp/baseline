import type { Database } from 'bun:sqlite';

/** The one list of sources, in the order the app and `bun run stats` show them. */
export const SOURCES = [
  { id: 'withings', label: 'Withings' },
  { id: 'oura', label: 'Oura' },
  { id: 'tonal', label: 'Tonal' },
  { id: 'peloton', label: 'Peloton' },
] as const;

export type SourceId = (typeof SOURCES)[number]['id'];

export type SourceStatus = {
  id: SourceId;
  label: string;
  connected: boolean;
  /** ISO-8601; always null until syncing exists (Phase 2). */
  lastSuccessfulSyncAt: string | null;
};

export function sourceStatuses(db: Database): SourceStatus[] {
  const connected = new Set(
    db.query<{ source: string }, []>('SELECT source FROM connections').all().map((r) => r.source),
  );
  return SOURCES.map(({ id, label }) => ({
    id,
    label,
    connected: connected.has(id),
    lastSuccessfulSyncAt: null,
  }));
}
