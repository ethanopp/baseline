import { expect, test } from 'bun:test';
import { SOURCES, type SourceStatus } from '../server/sources';
import { refreshMs } from './App';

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
