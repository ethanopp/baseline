import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENT_TYPES, daysUsed, openDb, recordEvent } from './db';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-db-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Midday local time, so hour offsets never cross a date boundary.
const now = new Date(2026, 5, 15, 12, 0, 0);
const daysAgo = (n: number, hours = 0) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12 + hours);

describe('daysUsed', () => {
  test('an empty database has 0 days', () => {
    const db = openDb(tempDir());
    expect(daysUsed(db, now)).toBe(0);
  });

  test('one open is 1 day', () => {
    const db = openDb(tempDir());
    recordEvent(db, EVENT_TYPES.dashboardOpened, now);
    expect(daysUsed(db, now)).toBe(1);
  });

  test('three opens on the same day are 1 day', () => {
    const db = openDb(tempDir());
    for (const h of [-3, 0, 2]) recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(0, h));
    expect(daysUsed(db, now)).toBe(1);
  });

  test('opens on two different days are 2 days', () => {
    const db = openDb(tempDir());
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(0));
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(1));
    expect(daysUsed(db, now)).toBe(2);
  });

  test('the window is today and the 27 days before it', () => {
    const db = openDb(tempDir());
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(28));
    expect(daysUsed(db, now)).toBe(0);
    recordEvent(db, EVENT_TYPES.dashboardOpened, daysAgo(27, -11));
    expect(daysUsed(db, now)).toBe(1);
  });

  test('days survive closing and reopening the database', () => {
    const dir = tempDir();
    const first = openDb(dir);
    recordEvent(first, EVENT_TYPES.dashboardOpened, now);
    first.close();
    expect(daysUsed(openDb(dir), now)).toBe(1);
  });
});
