import { expect, test } from 'bun:test';
import type { MeasureSources } from '../server/analytics/measures';
import type { Settings } from '../server/settings';
import { SOURCES, type SourceStatus } from '../server/sources';
import { chooseByHand, connectWithCredentials, fetchWorkout, refreshMs, saveMeasureOrder, saveSettings } from './App';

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

test('the screen re-reads every 2 s while any source syncs, otherwise every minute', () => {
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
