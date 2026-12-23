import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The one list of event names the server writes and `bun run stats` reads. */
export const EVENT_TYPES = { dashboardOpened: 'dashboard_opened' } as const;
export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

/** Events that count as a day of use for the bet (PRD "The bet"). */
const USE_EVENTS: readonly EventType[] = [EVENT_TYPES.dashboardOpened];

/** Where the SQLite file lives: `DATA_DIR`, default `data`, relative to the working directory. */
export function dataDir(): string {
  return resolve(process.env.DATA_DIR ?? 'data');
}

export function openDb(dir: string): Database {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'app.db'), { create: true, strict: true });
  // WAL lets `bun run stats` read while the app is running.
  db.run('PRAGMA journal_mode = WAL');
  db.run(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS connections (
    source TEXT PRIMARY KEY,
    connected_at TEXT NOT NULL
  )`);
  return db;
}

export function recordEvent(db: Database, type: EventType, at: Date = new Date()): void {
  db.query('INSERT INTO events (type, at) VALUES ($type, $at)').run({ type, at: at.toISOString() });
}

/** The server's local calendar date (follows `TZ`; unset means UTC). */
function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Days of use: the number of distinct local dates, among today and the
 * `windowDays - 1` dates before it, with at least one use event.
 */
export function daysUsed(db: Database, now: Date = new Date(), windowDays = 28): number {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (windowDays - 1));
  const firstDate = localDate(first);
  // Over-fetch by a day so DST shifts can't drop an event; the date filter below is exact.
  const since = new Date(first.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const placeholders = USE_EVENTS.map(() => '?').join(', ');
  const rows = db
    .query<{ at: string }, string[]>(`SELECT at FROM events WHERE type IN (${placeholders}) AND at >= ?`)
    .all(...USE_EVENTS, since);
  const days = new Set<string>();
  for (const { at } of rows) {
    const date = localDate(new Date(at));
    if (date >= firstDate) days.add(date);
  }
  return days.size;
}
