import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { hoursSince } from './hours';
import { sourceStatuses } from './index';
import { FAKE_WITHINGS_ENV } from './withings.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-sources-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function withRuns(runs: [finishedAt: string, ok: boolean, message: string | null][]) {
  const db = openDb(tempDir());
  db.run("INSERT INTO connections (source, connected_at) VALUES ('withings', '2026-06-01T00:00:00Z')");
  const insert = db.query('INSERT INTO sync_runs (source, started_at, finished_at, ok, message) VALUES (?, ?, ?, ?, ?)');
  for (const [at, ok, message] of runs) insert.run('withings', at, at, ok ? 1 : 0, message);
  return db;
}
const withings = (db: ReturnType<typeof openDb>) =>
  sourceStatuses(db, FAKE_WITHINGS_ENV).find((s) => s.id === 'withings');

describe('sourceStatuses', () => {
  test('with no variables set, Withings and Oura name what to add, Tonal needs none, Peloton is not available yet', () => {
    const statuses = sourceStatuses(openDb(tempDir()), {});
    expect(statuses.map((s) => [s.id, s.available, s.missingEnv, s.connect?.kind ?? null])).toEqual([
      ['withings', true, ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'], 'oauth'],
      ['oura', true, ['OURA_CLIENT_ID', 'OURA_CLIENT_SECRET', 'OURA_REDIRECT_URI'], 'oauth'],
      ['tonal', true, [], 'credentials'],
      ['peloton', false, [], null],
    ]);
  });

  test('an empty variable counts as missing', () => {
    const env = { ...FAKE_WITHINGS_ENV, WITHINGS_CLIENT_SECRET: '' };
    expect(sourceStatuses(openDb(tempDir()), env)[0]?.missingEnv).toEqual(['WITHINGS_CLIENT_SECRET']);
  });

  test('freshness is the latest successful run; the error is shown only while the latest run failed', () => {
    const failedLast = withRuns([
      ['2026-06-15T01:00:00Z', true, null],
      ['2026-06-15T02:00:00Z', true, 'history backfill: 3 days left'],
      ['2026-06-15T03:00:00Z', false, 'Withings: HTTP 502'],
    ]);
    expect(withings(failedLast)).toMatchObject({
      connected: true,
      lastSuccessfulSyncAt: '2026-06-15T02:00:00Z',
      lastError: 'Withings: HTTP 502',
    });

    const recovered = withRuns([
      ['2026-06-15T01:00:00Z', false, 'Withings: HTTP 502'],
      ['2026-06-15T02:00:00Z', true, null],
    ]);
    expect(withings(recovered)).toMatchObject({ lastSuccessfulSyncAt: '2026-06-15T02:00:00Z', lastError: null });

    expect(withings(withRuns([]))).toMatchObject({ connected: true, lastSuccessfulSyncAt: null, lastError: null });
  });
});

test('hoursSince counts whole hours, rounded down', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  expect(hoursSince('2026-06-15T11:01:00Z', now)).toBe(0);
  expect(hoursSince('2026-06-15T06:30:00Z', now)).toBe(5);
  expect(hoursSince('2026-06-14T12:00:00Z', now)).toBe(24);
});
