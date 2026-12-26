import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENT_TYPES, openDb, recordEvent } from '../src/server/db';
import type { SourceStatus } from '../src/server/sources';
import { renderStats, sourceLine } from './stats';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-stats-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('bun run stats', () => {
  test('with nothing set up it prints 0 days and four not connected lines', () => {
    expect(renderStats(openDb(tempDir()))).toBe(
      [
        'days_opened_28d: 0',
        'withings: not connected',
        'oura: not connected',
        'tonal: not connected',
        'peloton: not connected',
      ].join('\n'),
    );
  });

  test('one open prints 1 day, and still does after a restart', () => {
    const dir = tempDir();
    const db = openDb(dir);
    recordEvent(db, EVENT_TYPES.dashboardOpened);
    expect(renderStats(db).split('\n')[0]).toBe('days_opened_28d: 1');
    db.close();
    expect(renderStats(openDb(dir)).split('\n')[0]).toBe('days_opened_28d: 1');
  });

  test('a connected source that has not synced prints never synced', () => {
    const db = openDb(tempDir());
    db.run("INSERT INTO connections (source, connected_at) VALUES ('oura', '2026-01-01T00:00:00Z')");
    expect(renderStats(db).split('\n')).toContain('oura: never synced');
  });

  test('a synced source prints whole hours since its last successful sync', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const status: SourceStatus = {
      id: 'tonal',
      label: 'Tonal',
      available: false,
      missingEnv: [],
      connect: { kind: 'credentials', notice: 'Unofficial.' },
      connected: true,
      lastSuccessfulSyncAt: '2026-06-15T06:30:00Z',
      lastError: null,
      syncing: false,
    };
    expect(sourceLine(status, now)).toBe('tonal: 5h since last successful sync');
  });

  test('withings prints hours since its last successful sync from the sync log', () => {
    const db = openDb(tempDir());
    db.run("INSERT INTO connections (source, connected_at) VALUES ('withings', '2026-06-01T00:00:00Z')");
    const run = db.query(
      'INSERT INTO sync_runs (source, started_at, finished_at, ok, message) VALUES (?, ?, ?, ?, ?)',
    );
    run.run('withings', '2026-06-15T06:59:00Z', '2026-06-15T07:00:00Z', 1, null);
    // A later failure does not reset the hours since the last success.
    run.run('withings', '2026-06-15T10:00:00Z', '2026-06-15T10:00:01Z', 0, 'Withings: HTTP 500');
    expect(renderStats(db, new Date('2026-06-15T12:00:00Z')).split('\n')).toContain(
      'withings: 5h since last successful sync',
    );
  });

  test('a connected, synced Peloton prints its own line', () => {
    const db = openDb(tempDir());
    db.run("INSERT INTO connections (source, connected_at) VALUES ('peloton', '2026-06-01T00:00:00Z')");
    db.query('INSERT INTO sync_runs (source, started_at, finished_at, ok, message) VALUES (?, ?, ?, ?, ?)').run(
      'peloton',
      '2026-06-15T08:50:00Z',
      '2026-06-15T09:00:00Z',
      1,
      null,
    );
    expect(renderStats(db, new Date('2026-06-15T12:00:00Z')).split('\n')).toContain(
      'peloton: 3h since last successful sync',
    );
  });
});
