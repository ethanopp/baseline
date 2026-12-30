import type { Database } from 'bun:sqlite';
import { recordSyncRun } from '../db';
import { isSyncing } from '../sync';
import { ouraAdapter } from './oura';
import { pelotonAdapter } from './peloton';
import { tonalAdapter } from './tonal';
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
  /** The only way an adapter waits (to space out calls to a vendor); tests pass one that returns at once. */
  sleep: (ms: number) => Promise<void>;
};

export type SyncOutcome = {
  message: string | null;
  /** A part of the sync that failed while the rest was stored; the run still counts as successful. */
  error?: string | null;
};

/** What a credentials form sends. It is used for one sign-in and never kept. */
export type Credentials = { username: string; password: string };

/**
 * How a source connects: `oauth` sends the person to the vendor and back to the callback
 * (Withings, Oura); `credentials` signs in once from a form in the source's dialog in Settings
 * (Tonal, Peloton).
 */
export type ConnectMethod =
  | {
      kind: 'oauth';
      authorizeUrl(ctx: SourceContext, state: string): string;
      completeConnect(ctx: SourceContext, params: URLSearchParams): Promise<void>;
    }
  | {
      kind: 'credentials';
      /** Shown beside the form; an unofficial source says so here. */
      notice: string;
      /** Signs in and saves the connection; a thrown message never contains the credentials. */
      connectWithCredentials(ctx: SourceContext, creds: Credentials): Promise<void>;
    };

/**
 * One adapter per source: the variables it needs, how it connects and its sync.
 * Status is not an adapter method: `sourceStatuses` reads it for every source.
 */
export interface SourceAdapter {
  id: SourceId;
  /** Variables that must be set for the source to be offered. */
  requiredEnv: readonly string[];
  connect: ConnectMethod;
  sync(ctx: SourceContext): Promise<SyncOutcome>;
  /**
   * Rebuilds the source's common records (workouts, body measures, daily figures) from its raw
   * records; idempotent and local only. Its sync calls it too. A source that builds none leaves it out.
   */
  normalize?: (db: Database) => void;
}

/** Which sources have an adapter. */
export const ADAPTERS: Partial<Record<SourceId, SourceAdapter>> = {
  withings: withingsAdapter,
  oura: ouraAdapter,
  tonal: tonalAdapter,
  peloton: pelotonAdapter,
};

/**
 * Rebuilds every source's common records from the raw records already stored, with no call to a
 * vendor, so a change to a normalizer reaches history without a sync. main.ts runs it at startup.
 * One source's failure is recorded as that source's last error and stops neither another source
 * nor the start; its stored records stay as they were, since each normalizer writes in one transaction.
 */
export function rebuildFromRaw(db: Database, now: () => Date = () => new Date()): void {
  for (const adapter of Object.values(ADAPTERS)) {
    if (!adapter?.normalize) continue;
    const startedAt = now();
    try {
      adapter.normalize(db);
    } catch (err) {
      const message = `rebuilding from stored records failed: ${err instanceof Error ? err.message : String(err)}`;
      // The source id and the message only, never a payload.
      console.error(`${adapter.id}: ${message}`);
      try {
        recordSyncRun(db, { source: adapter.id, startedAt, finishedAt: now(), ok: false, message });
      } catch (logErr) {
        console.error(`failed to record the ${adapter.id} rebuild failure`, logErr instanceof Error ? logErr.message : logErr);
      }
    }
  }
}

/** How a source connects, as the screen needs it; null when the source has no adapter. */
export type ConnectKind = { kind: 'oauth' } | { kind: 'credentials'; notice: string } | null;

function connectKind(adapter: SourceAdapter | undefined): ConnectKind {
  if (!adapter) return null;
  const c = adapter.connect;
  return c.kind === 'oauth' ? { kind: 'oauth' } : { kind: 'credentials', notice: c.notice };
}

export type SourceStatus = {
  id: SourceId;
  label: string;
  /** An adapter exists in this version. */
  available: boolean;
  /** Required variables that are unset or empty; `[]` when not available. */
  missingEnv: string[];
  /** How the source connects: a link to the vendor, or the credentials form in its dialog in Settings. */
  connect: ConnectKind;
  connected: boolean;
  /** ISO-8601 finish time of the latest successful sync. */
  lastSuccessfulSyncAt: string | null;
  /**
   * The latest sync's message when that sync failed, or the error of a part that failed while the
   * rest was stored; otherwise null.
   */
  lastError: string | null;
  /** A sync of this source is under way in this server process. */
  syncing: boolean;
};

/** The one place that decides whether a source is offered, how it connects, and whether it is connected, fresh, failing or syncing. */
export function sourceStatuses(db: Database, env: SourceEnv = process.env): SourceStatus[] {
  const connected = new Set(
    db.query<{ source: string }, []>('SELECT source FROM connections').all().map((r) => r.source),
  );
  const runs = new Map(
    db
      .query<{ source: string; ok: number; message: string | null; error: string | null; last_ok: string | null }, []>(
        `SELECT source, ok, message, error, last_ok FROM (
           SELECT source, ok, message, error,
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
      connect: connectKind(adapter),
      connected: connected.has(id),
      lastSuccessfulSyncAt: run?.last_ok ?? null,
      lastError: run ? (run.ok ? run.error : (run.message ?? 'sync failed')) : null,
      syncing: isSyncing(id),
    };
  });
}
