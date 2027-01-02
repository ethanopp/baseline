import { afterEach, expect, test } from 'bun:test';
import { QueryObserver } from '@tanstack/react-query';
import type { MeasureSources } from '../server/analytics/measures';
import type { MovementRow } from '../server/analytics/movements';
import type { Settings } from '../server/settings';
import { SOURCES, type SourceStatus } from '../server/sources';
import {
  beforeSave,
  chooseByHand,
  connectWithCredentials,
  createQueryClient,
  fetchWorkout,
  queries,
  refreshData,
  refreshMs,
  saveMeasureOrder,
  saveSettings,
  showStatuses,
  shownMovement,
  syncEnded,
} from './api';

const statuses = (syncing: string[]): SourceStatus[] =>
  SOURCES.map(({ id, label }) => ({
    id,
    label,
    available: true,
    missingEnv: [],
    connect: { kind: 'oauth' as const },
    connected: true,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: syncing.includes(id),
  }));

const NO_KPIS = { ranges: [], sections: { '30d': [], '90d': [], '1y': [], all: [] } };

test('the statuses are re-read every 2 s while any source syncs, otherwise every minute', () => {
  expect(refreshMs(statuses(['oura']))).toBe(2_000);
  expect(refreshMs(statuses([]))).toBe(60_000);
  expect(refreshMs(null)).toBe(60_000);
});

const answering = (status: number, body: unknown) =>
  (async () => Response.json(body, { status })) as unknown as typeof fetch;

test('a saved setting resolves to what the server returned', async () => {
  const saved: Settings = { units: 'kg', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} };
  expect(await saveSettings({ units: 'kg' }, answering(200, saved))).toEqual(saved);
});

test('a failed save rejects with the server\'s reason', async () => {
  await expect(saveSettings({ units: 'kg' }, answering(400, { error: 'Invalid value for units' }))).rejects.toThrow(
    'Invalid value for units',
  );
  await expect(saveSettings({ units: 'kg' }, answering(500, { error: 'disk full' }))).rejects.toThrow('500');
});

test('a measure order is PUT to its measure, and resolves to the section the server returned', async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const section: MeasureSources[] = [{ id: 'sleepScore', label: 'Sleep score', sources: [] }];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return Response.json(section);
  }) as unknown as typeof fetch;
  expect(await saveMeasureOrder('sleepScore', ['withings', 'oura'], fetchImpl)).toEqual(section);
  expect(seen).toEqual([
    {
      url: '/api/measure-sources/sleepScore',
      init: { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"order":["withings","oura"]}' },
    },
  ]);
  await expect(saveMeasureOrder('sleepScore', ['oura'], answering(400, { error: 'Unknown source' }))).rejects.toThrow(
    'Unknown source',
  );
});

test('connecting with a password POSTs the form and resolves to the statuses; a refusal carries the reason', async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return Response.json(statuses([]));
  }) as unknown as typeof fetch;
  const creds = { username: 'owner@example.com', password: 'pw' };
  expect(await connectWithCredentials('tonal', creds, fetchImpl)).toEqual(statuses([]));
  expect(seen).toEqual([
    {
      url: '/api/sources/tonal/connect',
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds) },
    },
  ]);
  await expect(
    connectWithCredentials('tonal', creds, answering(400, { error: 'Tonal: invalid_grant (HTTP 403)' })),
  ).rejects.toThrow('Tonal: invalid_grant (HTTP 403)');
});

test("a split or merge goes to the workout's encoded address; a refusal rejects with the server's reason", async () => {
  const asked: [string, RequestInit | undefined][] = [];
  const recording = (async (url: string, init?: RequestInit) => {
    asked.push([url, init]);
    return Response.json({ ok: true });
  }) as unknown as typeof fetch;
  expect(await chooseByHand('oura:s1', { split: true }, recording)).toEqual({ ok: true });
  expect(await chooseByHand('oura:s4', { mergeWith: 'peloton:s5' }, recording)).toEqual({ ok: true });
  expect(asked.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
    ['/api/workouts/oura%3As1/split', 'POST', undefined],
    ['/api/workouts/oura%3As4/merge', 'POST', JSON.stringify({ with: 'peloton:s5' })],
  ]);
  const refused = answering(400, { error: 'Only workouts from different sources can be merged' });
  await expect(chooseByHand('oura:s4', { mergeWith: 'oura:s1' }, refused)).rejects.toThrow('Only workouts from different sources');
});

test('a workout that no longer exists reads as null, so its sheet closes; any other failure rejects', async () => {
  expect(await fetchWorkout('oura:s1', answering(404, { error: 'No such workout' }))).toBeNull();
  expect(await fetchWorkout('oura:s1', answering(200, { id: 'oura:s1' }))).toEqual({ id: 'oura:s1' } as never);
  await expect(fetchWorkout('oura:s1', answering(500, { error: 'disk full' }))).rejects.toThrow('500');
});

test('a sync ending, a new sync result, an error or a connect counts as a change; a sync under way does not', () => {
  const syncing = statuses(['oura']);
  expect(syncEnded(statuses([]), statuses([]))).toBe(false);
  expect(syncEnded(statuses([]), syncing)).toBe(false);
  expect(syncEnded(syncing, statuses([]))).toBe(true);
  const synced = statuses([]).map((s) => (s.id === 'oura' ? { ...s, lastSuccessfulSyncAt: '2026-12-27T10:00:00Z' } : s));
  expect(syncEnded(statuses([]), synced)).toBe(true);
  const failed = statuses([]).map((s) => (s.id === 'oura' ? { ...s, lastError: 'Oura: 401' } : s));
  expect(syncEnded(statuses([]), failed)).toBe(true);
  const disconnected = statuses([]).map((s) => (s.id === 'tonal' ? { ...s, connected: false } : s));
  expect(syncEnded(statuses([]), disconnected)).toBe(true);
  expect(syncEnded(disconnected, statuses([]))).toBe(true);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A fetch whose answers the test releases by hand, recording each request's address and signal. */
function heldFetch() {
  const held: { url: string; signal?: AbortSignal | null; answer: (body: unknown) => void }[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      held.push({ url, signal: init?.signal, answer: (body) => resolve(Response.json(body)) });
    })) as unknown as typeof fetch;
  return held;
}

test('after an action, every read but the statuses is re-read: shown ones now, the rest when next shown', async () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses([]));
  client.setQueryData(queries.kpis.queryKey, NO_KPIS);
  client.setQueryData(queries.workouts({ type: null, source: null, range: '90d', pages: 1 }).queryKey, { workouts: [], more: false, sources: [] });
  await refreshData(client);
  expect(client.getQueryState(queries.sources.queryKey)?.isInvalidated).toBe(false);
  expect(client.getQueryState(queries.kpis.queryKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(queries.workouts({ type: null, source: null, range: '90d', pages: 1 }).queryKey)?.isInvalidated).toBe(true);
});

test('statuses saying a sync has ended re-read the figures; statuses saying one is under way do not', () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses([]));
  client.setQueryData(queries.kpis.queryKey, NO_KPIS);
  client.setQueryData(queries.sources.queryKey, statuses(['oura']));
  expect(client.getQueryState(queries.kpis.queryKey)?.isInvalidated).toBe(false);
  client.setQueryData(queries.sources.queryKey, statuses([]));
  expect(client.getQueryState(queries.kpis.queryKey)?.isInvalidated).toBe(true);
});

test('a save aborts the settings read under way, so its older answer never replaces what the save returned', async () => {
  const held = heldFetch();
  const client = createQueryClient();
  const stale: Settings = { units: 'lb', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} };
  const reading = client.fetchQuery(queries.settings).catch(() => 'cancelled');
  expect(held.map((h) => h.url)).toEqual(['/api/settings']);

  await beforeSave(client);
  expect(held[0]?.signal?.aborted).toBe(true);
  const saved = { ...stale, units: 'kg' as const };
  client.setQueryData(queries.settings.queryKey, saved);
  held[0]?.answer(stale);
  expect(await reading).toBe('cancelled');
  expect(client.getQueryData(queries.settings.queryKey)).toEqual(saved);
});

test('the statuses an action returned are not replaced by a read that began before it', async () => {
  const held = heldFetch();
  const client = createQueryClient();
  const reading = client.fetchQuery(queries.sources).catch(() => 'cancelled');
  const disconnected = statuses([]).map((s) => ({ ...s, connected: false }));
  await showStatuses(client, disconnected);
  held[0]?.answer(statuses([]));
  expect(await reading).toBe('cancelled');
  expect(client.getQueryData(queries.sources.queryKey)).toEqual(disconnected);
});

test('a slow answer for an earlier filter is dropped in favour of the latest one', async () => {
  const held = heldFetch();
  const client = createQueryClient();
  const observer = new QueryObserver(client, queries.workouts({ type: null, source: null, range: '90d', pages: 1 }));
  const unsubscribe = observer.subscribe(() => {});
  observer.setOptions(queries.workouts({ type: 'cardio', source: null, range: '30d', pages: 1 }));
  expect(held.map((h) => h.url)).toEqual(['/api/workouts?pages=1&range=90d', '/api/workouts?pages=1&range=30d&type=cardio']);

  const answer = (name: string) => ({ workouts: [{ id: name }], more: false, sources: [] });
  held[1]?.answer(answer('latest'));
  await Bun.sleep(0);
  held[0]?.answer(answer('earlier'));
  await Bun.sleep(0);
  expect(observer.getCurrentResult().data).toEqual(answer('latest') as never);
  unsubscribe();
});

test('the Cardio page asks for every type, or one, each its own read; a sync re-reads it', async () => {
  const held = heldFetch();
  const client = createQueryClient();
  const observer = new QueryObserver(client, queries.cardio(null));
  const unsubscribe = observer.subscribe(() => {});
  observer.setOptions(queries.cardio('bike'));
  expect(held.map((h) => h.url)).toEqual(['/api/cardio', '/api/cardio?type=bike']);
  unsubscribe();
  await refreshData(client);
  expect(client.getQueryState(queries.cardio('bike').queryKey)?.isInvalidated).toBe(true);
});

test("the Strength page's reads ask for every region, or one, each its own read", () => {
  const held = heldFetch();
  const client = createQueryClient();
  for (const region of [null, 'lower'] as const) {
    void client.prefetchQuery(queries.strength(region));
    void client.prefetchQuery(queries.movements(region));
    void client.prefetchQuery(queries.effortByMovement(region));
  }
  expect(held.map((h) => h.url)).toEqual([
    '/api/strength',
    '/api/movements',
    '/api/effort-by-movement',
    '/api/strength?region=lower',
    '/api/movements?region=lower',
    '/api/effort-by-movement?region=lower',
  ]);
});

test("the movement shown is the chosen one while it is in the region's list, else that list's first", () => {
  const row = (id: string) => ({ id }) as MovementRow;
  expect(shownMovement('curl', [row('squat'), row('curl')])).toBe('curl');
  expect(shownMovement('bench', [row('squat'), row('lunge')])).toBe('squat');
  expect(shownMovement('bench', [])).toBeNull();
});
