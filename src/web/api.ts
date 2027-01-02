import { keepPreviousData, QueryClient, queryOptions } from '@tanstack/react-query';
import type { ActivityYear } from '../server/analytics/activity';
import type { BodyPage } from '../server/analytics/body';
import type { CardioEffort, CardioPage, CardioSignals } from '../server/analytics/cardio';
import type { EffortByMovement } from '../server/analytics/effort-by-movement';
import type { MeasureId, MeasureSources } from '../server/analytics/measures';
import type { MovementProgress, MovementRow } from '../server/analytics/movements';
import type { MuscleMap, MuscleName } from '../server/analytics/muscles';
import type { Region } from '../server/muscles';
import type { KpiFigures } from '../server/analytics/overview';
import type { RangeId } from '../server/analytics/ranges';
import type { StrengthPage } from '../server/analytics/strength';
import type { WorkoutKind } from '../server/analytics/workout-records';
import type { WorkoutDetail, WorkoutHistory } from '../server/analytics/workouts';
import type { Settings } from '../server/settings';
import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import type { CardioFamily, WorkoutType } from '../server/workout-types';

/**
 * The client's one owner of the API: every endpoint's address, its cache key and fetcher, how
 * often what is on screen is re-read, and what is re-read after an action.
 */

/** How often the screen re-reads the server, so a scheduled sync shows up without a click. */
export const REFRESH_MS = 60_000;
/** How often the statuses are re-read while a sync is under way, so its result shows soon after it ends. */
export const SYNCING_REFRESH_MS = 2_000;

/** The statuses' refresh delay: quicker while any source is syncing. */
export function refreshMs(sources: SourceStatus[] | null): number {
  return sources?.some((s) => s.syncing) ? SYNCING_REFRESH_MS : REFRESH_MS;
}

/** A JSON answer, or an error naming the status and the server's own `error` text when it sent one. */
export async function getJson<T>(path: string, init?: RequestInit, fetchImpl: typeof fetch = fetch): Promise<T> {
  return readJson<T>(await fetchImpl(path, init));
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const detail = typeof body?.error === 'string' ? `: ${body.error}` : '';
    throw new Error(`${res.status} ${res.statusText}${detail}`);
  }
  return (await res.json()) as T;
}

/** Save a change to the settings; resolves to every setting as the server now has them. */
export function saveSettings(patch: Partial<Settings>, fetchImpl: typeof fetch = fetch): Promise<Settings> {
  const init = { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) };
  return getJson<Settings>('/api/settings', init, fetchImpl);
}

/** Rank one measure's sources; resolves to the section as the server now has it. */
export function saveMeasureOrder(
  id: MeasureId,
  order: SourceId[],
  fetchImpl: typeof fetch = fetch,
): Promise<MeasureSources[]> {
  const init = { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order }) };
  return getJson<MeasureSources[]>(`/api/measure-sources/${id}`, init, fetchImpl);
}

/** A workout's address under /api/workouts; its id holds a ':', so it is encoded. */
const workoutPath = (id: string) => `/api/workouts/${encodeURIComponent(id)}`;

/** A workout's sheet, as the server has it now; null when there is no such workout any more. */
export async function fetchWorkout(id: string, fetchImpl: typeof fetch = fetch): Promise<WorkoutDetail | null> {
  const res = await fetchImpl(workoutPath(id));
  return res.status === 404 ? null : readJson<WorkoutDetail>(res);
}

/** Split a merged workout into its sources' workouts, or merge it by hand with another (`withId`). */
export function chooseByHand(
  id: string,
  choice: { split: true } | { mergeWith: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true }> {
  const init: RequestInit =
    'split' in choice
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ with: choice.mergeWith }) };
  return getJson<{ ok: true }>(`${workoutPath(id)}/${'split' in choice ? 'split' : 'merge'}`, init, fetchImpl);
}

/** Connect a source with a password; resolves to every source's status as the server now has it. */
export function connectWithCredentials(
  id: SourceId,
  creds: Credentials,
  fetchImpl: typeof fetch = fetch,
): Promise<SourceStatus[]> {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds) };
  return getJson<SourceStatus[]>(`/api/sources/${id}/connect`, init, fetchImpl);
}

/** Start a source's sync (or join the one under way); resolves to every source's status. */
export function startSync(id: SourceId, fetchImpl: typeof fetch = fetch): Promise<SourceStatus[]> {
  return getJson<SourceStatus[]>(`/api/sources/${id}/sync`, { method: 'POST' }, fetchImpl);
}

/** Forget a source's connection, keeping its stored records; resolves to every source's status. */
export function disconnectSource(id: SourceId, fetchImpl: typeof fetch = fetch): Promise<SourceStatus[]> {
  return getJson<SourceStatus[]>(`/api/sources/${id}/disconnect`, { method: 'POST' }, fetchImpl);
}

/** What Workout History asks for: one type or all, one source or all, the date filter's range, and how many pages of the newest. */
export type HistoryQuery = { type: WorkoutType | null; source: SourceId | null; range: RangeId; pages: number };

/** The Workout History request for a query; the server owns the page size. */
export function historyPath({ type, source, range, pages }: HistoryQuery): string {
  const params = new URLSearchParams({ pages: String(pages), range });
  if (type) params.set('type', type);
  if (source) params.set('source', source);
  return `/api/workouts?${params}`;
}

/** The movement the Strength page shows: the one chosen (null when none is) while it is in the list, else the most recently trained. */
export function shownMovement(chosen: string | null, list: readonly MovementRow[]): string | null {
  return list.find((m) => m.id === chosen)?.id ?? list[0]?.id ?? null;
}

/** A read of one endpoint, cached under its name; aborting the request when the query is cancelled. */
const read = <T>(name: string, path: string) =>
  queryOptions({ queryKey: [name], queryFn: ({ signal }) => getJson<T>(path, { signal }) });

/** A Strength read narrowed to one body region, keyed by it, with `?region=` only when there is one. */
const byRegion = <T>(name: string, path: string, region: Region | null) =>
  queryOptions({
    queryKey: [name, region],
    queryFn: ({ signal }) => getJson<T>(region === null ? path : `${path}?${new URLSearchParams({ region })}`, { signal }),
    placeholderData: keepPreviousData,
  });

/**
 * Every read the screen makes, one cache entry per key, so data several cards show is fetched once.
 * A key's first part is the endpoint's name.
 */
export const queries = {
  sources: queryOptions({
    queryKey: ['sources'],
    queryFn: ({ signal }) => getJson<SourceStatus[]>('/api/sources', { signal }),
    // The statuses follow a sync closely; the figures are re-read once one ends (`watchSyncs`).
    refetchInterval: (q) => refreshMs(q.state.data ?? null),
  }),
  settings: read<Settings>('settings', '/api/settings'),
  // The workout types the connected sources have records of (before unticking): which tabs exist.
  workoutTypes: read<WorkoutType[]>('workoutTypes', '/api/workout-types'),
  workoutKinds: read<WorkoutKind[]>('workoutKinds', '/api/workout-kinds'),
  measureSources: read<MeasureSources[]>('measureSources', '/api/measure-sources'),
  muscleNames: read<MuscleName[]>('muscleNames', '/api/muscle-names'),
  kpis: read<KpiFigures>('kpis', '/api/kpis'),
  cardioEffort: read<CardioEffort | null>('cardioEffort', '/api/cardio-effort'),
  cardioSignals: read<CardioSignals | null>('cardioSignals', '/api/cardio-signals'),
  activity: read<ActivityYear | null>('activity', '/api/activity'),
  body: read<BodyPage>('body', '/api/body'),
  muscles: read<MuscleMap | null>('muscles', '/api/muscles'),
  // Each movement and range, each Cardio type, and each history query, is its own key: only the latest one asked
  // for is shown, so a slow answer for an earlier one is dropped. The earlier answer stays on
  // screen until the new one arrives.
  movement: (id: string | null, range: RangeId) =>
    queryOptions({
      queryKey: ['movement', id, range],
      queryFn: ({ signal }) =>
        getJson<MovementProgress>(`/api/movements/${encodeURIComponent(id ?? '')}?${new URLSearchParams({ range })}`, { signal }),
      enabled: id !== null,
      placeholderData: keepPreviousData,
    }),
  // The Cardio page for one type (null: every type); the server answers which type it applied.
  cardio: (type: CardioFamily | null) =>
    queryOptions({
      queryKey: ['cardio', type],
      queryFn: ({ signal }) => getJson<CardioPage>(type === null ? '/api/cardio' : `/api/cardio?${new URLSearchParams({ type })}`, { signal }),
      placeholderData: keepPreviousData,
    }),
  // The Strength page's reads for one body region (null: every region); the server answers which it applied.
  strength: (region: Region | null) => byRegion<StrengthPage>('strength', '/api/strength', region),
  movements: (region: Region | null) => byRegion<MovementRow[]>('movements', '/api/movements', region),
  effortByMovement: (region: Region | null) =>
    byRegion<EffortByMovement | null>('effortByMovement', '/api/effort-by-movement', region),
  workouts: (query: HistoryQuery) =>
    queryOptions({
      queryKey: ['workouts', query],
      queryFn: ({ signal }) => getJson<WorkoutHistory>(historyPath(query), { signal }),
      placeholderData: keepPreviousData,
    }),
};

/** The reads a save changes the answer of, so one that began before the save must not land after it. */
export const FORM_KEYS = [
  queries.settings.queryKey,
  queries.measureSources.queryKey,
  queries.workoutKinds.queryKey,
  queries.muscleNames.queryKey,
] as const;

/** Before a save: drop the form reads under way, so what the save returns is not overwritten by older answers. */
export async function beforeSave(client: QueryClient): Promise<void> {
  await Promise.all(FORM_KEYS.map((queryKey) => client.cancelQueries({ queryKey })));
}

/** Show the statuses an action returned, dropping a read under way that began before it. */
export async function showStatuses(client: QueryClient, statuses: SourceStatus[]): Promise<void> {
  await client.cancelQueries({ queryKey: queries.sources.queryKey });
  client.setQueryData(queries.sources.queryKey, statuses);
}

/**
 * After anything that changes the figures (a save, a split or merge, a connect, a sync ending):
 * what is on screen is re-read now, and everything else when it is next shown. The statuses are
 * not, as they say what changed.
 */
export function refreshData(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== queries.sources.queryKey[0] });
}

/** Whether new statuses say a sync has ended, or a source was connected or disconnected, since the previous ones. */
export function syncEnded(prev: readonly SourceStatus[], next: readonly SourceStatus[]): boolean {
  return next.some((n) => {
    const p = prev.find((s) => s.id === n.id);
    return (
      !p ||
      p.connected !== n.connected ||
      p.lastSuccessfulSyncAt !== n.lastSuccessfulSyncAt ||
      p.lastError !== n.lastError ||
      (p.syncing && !n.syncing)
    );
  });
}

/**
 * Statuses before figures: whenever newly read (or newly returned) statuses say a sync has ended,
 * the figures are re-read, so those shown are never older than a status saying a sync has ended.
 */
function watchSyncs(client: QueryClient): void {
  let last: SourceStatus[] | undefined;
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.query.queryKey[0] !== queries.sources.queryKey[0]) return;
    const next = event.query.state.data as SourceStatus[];
    if (last && syncEnded(last, next)) void refreshData(client);
    last = next;
  });
}

/** The screen's one cache: answers are fresh for a minute, re-read while shown and when the window is back in view. */
export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: REFRESH_MS, refetchInterval: REFRESH_MS, refetchOnWindowFocus: true, retry: 1 },
    },
  });
  watchSyncs(client);
  return client;
}
