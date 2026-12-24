import { expect, test } from 'bun:test';
import { SOURCES, type SourceStatus } from '../server/sources';
import { refreshMs, saveSettings } from './App';

const statuses = (syncing: string[]): SourceStatus[] =>
  SOURCES.map(({ id, label }) => ({
    id,
    label,
    available: true,
    missingEnv: [],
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
  expect(await saveSettings({ units: 'kg' }, answering(200, { units: 'kg' }))).toEqual({ units: 'kg' });
});

test('a failed save rejects with the server\'s reason', async () => {
  await expect(saveSettings({ units: 'kg' }, answering(400, { error: 'Invalid value for units' }))).rejects.toThrow(
    'Invalid value for units',
  );
  await expect(saveSettings({ units: 'kg' }, answering(500, { error: 'disk full' }))).rejects.toThrow('500');
});
