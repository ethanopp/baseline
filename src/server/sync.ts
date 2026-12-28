import { ADAPTERS, SOURCES, type SourceContext, type SourceEnv, type SourceId, sourceStatuses } from './sources';

const DEFAULT_INTERVAL_MINUTES = 360;
/** The first scheduled sync waits this long after start (or one interval, if shorter). */
const FIRST_RUN_DELAY_MS = 5_000;

const running = new Map<SourceId, Promise<void>>();

/**
 * Sync one source if it is connected, has an adapter and has its variables, and record
 * the attempt in the sync log. One run per source at a time: a second call joins the first.
 * Never rejects; a failure is recorded for that source only.
 */
export function syncSource(ctx: SourceContext, id: SourceId): Promise<void> {
  const inFlight = running.get(id);
  if (inFlight) return inFlight;
  const run = runOnce(ctx, id)
    .catch((err) => console.error(`the ${id} sync could not run`, err))
    .finally(() => running.delete(id));
  running.set(id, run);
  return run;
}

/** True from the moment `syncSource` is called for this source until that run settles. */
export function isSyncing(id: SourceId): boolean {
  return running.has(id);
}

async function runOnce(ctx: SourceContext, id: SourceId): Promise<void> {
  const adapter = ADAPTERS[id];
  const status = sourceStatuses(ctx.db, ctx.env).find((s) => s.id === id);
  if (!adapter || !status?.connected || status.missingEnv.length > 0) return;

  const startedAt = ctx.now();
  let ok = true;
  let message: string | null;
  let error: string | null = null;
  try {
    ({ message, error = null } = await adapter.sync(ctx));
  } catch (err) {
    ok = false;
    // Adapters build messages from the vendor's status fields only, never tokens or bodies.
    message = err instanceof Error ? err.message : String(err);
  }
  try {
    ctx.db
      .query('INSERT INTO sync_runs (source, started_at, finished_at, ok, message, error) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, startedAt.toISOString(), ctx.now().toISOString(), ok ? 1 : 0, message, error);
  } catch (err) {
    // The data is already saved; a missing log row must not turn that into a failure.
    console.error(`failed to record the ${id} sync`, err);
  }
}

/** Every source in order, one at a time; one source's failure never stops the next. */
export async function syncAll(ctx: SourceContext): Promise<void> {
  for (const { id } of SOURCES) await syncSource(ctx, id);
}

/** `SYNC_INTERVAL_MINUTES`, default 360 (6 hours); fractions are allowed. */
export function syncIntervalMs(env: SourceEnv): number {
  const raw = env.SYNC_INTERVAL_MINUTES;
  if (raw === undefined || raw.trim() === '') return DEFAULT_INTERVAL_MINUTES * 60_000;
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    console.warn(`SYNC_INTERVAL_MINUTES=${raw} is not a positive number; using ${DEFAULT_INTERVAL_MINUTES}`);
    return DEFAULT_INTERVAL_MINUTES * 60_000;
  }
  return minutes * 60_000;
}

/**
 * Sync everything shortly after start, then every `intervalMs`. The returned function
 * stops the schedule and resolves once a sync already under way has finished.
 */
export function startScheduler(ctx: SourceContext, intervalMs: number): () => Promise<void> {
  let current: Promise<void> | null = null;
  const tick = () => {
    // A tick that finds the last run still going is skipped, so runs never pile up.
    if (current) return;
    current = syncAll(ctx).finally(() => {
      current = null;
    });
  };
  let interval: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    tick();
    interval = setInterval(tick, intervalMs);
  }, Math.min(FIRST_RUN_DELAY_MS, intervalMs));
  return () => {
    clearTimeout(first);
    clearInterval(interval);
    return current ?? Promise.resolve();
  };
}
