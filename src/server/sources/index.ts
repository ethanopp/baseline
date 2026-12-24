import type { Database } from 'bun:sqlite';
import { isSyncing } from '../sync';
import { ouraAdapter } from './oura';
import { withingsAdapter } from './withings';

/** The one list of sources, in the order the app and `bun run stats` show them. */
export const SOURCES = [
  { id: 'withings', label: 'Withings' },
  { id: 'oura', label: 'Oura' },
  { id: 'tonal', label: 'Tonal' },
  { id: 'peloton', label: 'Peloton' },
] as const;

export type SourceId = (typeof SOURCES)[number]['id'];

/** A source's display name; an id that is not a source shows as itself. */
export const sourceLabel = (id: string): string => SOURCES.find((s) => s.id === id)?.label ?? id;

export type SourceEnv = Record<string, string | undefined>;

/** What an adapter may touch. main.ts builds it from the process; tests build it with a fake vendor. */
export type SourceContext = {
  db: Database;
  env: SourceEnv;
  fetch: typeof fetch;
  now: () => Date;
};

export type SyncOutcome = { message: string | null };

/**
 * One adapter per source. The connect half is OAuth-shaped (Withings, Oura);
 * status is not an adapter method: `sourceStatuses` reads it for every source.
 */
export interface SourceAdapter {
  id: SourceId;
  /** Variables that must be set for the source to be offered. */
  requiredEnv: readonly string[];
  authorizeUrl(ctx: SourceContext, state: string): string;
  completeConnect(ctx: SourceContext, params: URLSearchParams): Promise<void>;
  sync(ctx: SourceContext): Promise<SyncOutcome>;
}

/** Which sources have an adapter. */
export const ADAPTERS: Partial<Record<SourceId, SourceAdapter>> = { withings: withingsAdapter, oura: ouraAdapter };

export type SourceStatus = {
  id: SourceId;
  label: string;
  /** An adapter exists in this version. */
  available: boolean;
  /** Required variables that are unset or empty; `[]` when not available. */
  missingEnv: string[];
  connected: boolean;
  /** ISO-8601 finish time of the latest successful sync. */
  lastSuccessfulSyncAt: string | null;
  /** The latest sync's message when that sync failed, otherwise null. */
  lastError: string | null;
  /** A sync of this source is under way in this server process. */
  syncing: boolean;
};

/** The one place that decides whether a source is offered, connected, fresh, failing or syncing. */
export function sourceStatuses(db: Database, env: SourceEnv = process.env): SourceStatus[] {
  const connected = new Set(
    db.query<{ source: string }, []>('SELECT source FROM connections').all().map((r) => r.source),
  );
  const runs = new Map(
    db
      .query<{ source: string; ok: number; message: string | null; last_ok: string | null }, []>(
        `SELECT source, ok, message, last_ok FROM (
           SELECT source, ok, message,
             MAX(CASE WHEN ok = 1 THEN finished_at END) OVER (PARTITION BY source) AS last_ok,
             ROW_NUMBER() OVER (PARTITION BY source ORDER BY finished_at DESC, id DESC) AS rn
           FROM sync_runs
         ) WHERE rn = 1`,
      )
      .all()
      .map((r) => [r.source, r]),
  );
  return SOURCES.map(({ id, label }) => {
    const adapter = ADAPTERS[id];
    const run = runs.get(id);
    return {
      id,
      label,
      available: adapter !== undefined,
      missingEnv: adapter ? adapter.requiredEnv.filter((name) => !env[name]) : [],
      connected: connected.has(id),
      lastSuccessfulSyncAt: run?.last_ok ?? null,
      lastError: run && !run.ok ? (run.message ?? 'sync failed') : null,
      syncing: isSyncing(id),
    };
  });
}
