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
  // One row per source; a row existing means connected. Token columns were added in Phase 2.
  db.run(`CREATE TABLE IF NOT EXISTS connections (
    source TEXT PRIMARY KEY,
    connected_at TEXT NOT NULL
  )`);
  addColumnIfMissing(db, 'connections', 'access_token', 'TEXT');
  addColumnIfMissing(db, 'connections', 'refresh_token', 'TEXT');
  addColumnIfMissing(db, 'connections', 'expires_at', 'TEXT');
  addColumnIfMissing(db, 'connections', 'vendor_user_id', 'TEXT');
  addColumnIfMissing(db, 'connections', 'scope', 'TEXT');
  // The sync log: one row per attempt, the only record of freshness.
  db.run(`CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    ok INTEGER NOT NULL,
    message TEXT
  )`);
  db.run('CREATE INDEX IF NOT EXISTS sync_runs_source_finished ON sync_runs (source, finished_at)');
  // Where each source's streams resume; the cursor is JSON the adapter owns.
  db.run(`CREATE TABLE IF NOT EXISTS sync_cursors (
    source TEXT NOT NULL,
    stream TEXT NOT NULL,
    cursor TEXT NOT NULL,
    PRIMARY KEY (source, stream)
  )`);
  // Every record a source returned, as received, keyed by the vendor's own id.
  db.run(`CREATE TABLE IF NOT EXISTS raw_records (
    source TEXT NOT NULL,
    kind TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (source, kind, vendor_id)
  )`);
  // Body measures (weight is type 1), value and power-of-ten unit exactly as the vendor sent them.
  db.run(`CREATE TABLE IF NOT EXISTS body_measures (
    source TEXT NOT NULL,
    group_id TEXT NOT NULL,
    type INTEGER NOT NULL,
    measured_at TEXT NOT NULL,
    value INTEGER NOT NULL,
    unit INTEGER NOT NULL,
    PRIMARY KEY (source, group_id, type)
  )`);
  db.run('CREATE INDEX IF NOT EXISTS body_measures_type_measured ON body_measures (type, measured_at)');
  // The person's choices, one row per key; the value is JSON that settings.ts owns.
  db.run(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);
  return db;
}

/** Schema changes are additive: add a column to a table an older version created. */
function addColumnIfMissing(db: Database, table: string, column: string, decl: string): void {
  const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

/** Store one record as received; a repeat replaces it, so syncing twice never duplicates. */
export function upsertRaw(
  db: Database,
  rec: { source: string; kind: string; vendorId: string; payload: unknown; fetchedAt: Date },
): void {
  db.query(
    `INSERT INTO raw_records (source, kind, vendor_id, payload, fetched_at)
     VALUES ($source, $kind, $vendorId, $payload, $fetchedAt)
     ON CONFLICT (source, kind, vendor_id) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`,
  ).run({
    source: rec.source,
    kind: rec.kind,
    vendorId: rec.vendorId,
    payload: JSON.stringify(rec.payload),
    fetchedAt: rec.fetchedAt.toISOString(),
  });
}

export function readCursor<T>(db: Database, source: string, stream: string): T | null {
  const row = db
    .query<{ cursor: string }, [string, string]>('SELECT cursor FROM sync_cursors WHERE source = ? AND stream = ?')
    .get(source, stream);
  return row ? (JSON.parse(row.cursor) as T) : null;
}

export function writeCursor(db: Database, source: string, stream: string, cursor: unknown): void {
  db.query(
    `INSERT INTO sync_cursors (source, stream, cursor) VALUES (?, ?, ?)
     ON CONFLICT (source, stream) DO UPDATE SET cursor = excluded.cursor`,
  ).run(source, stream, JSON.stringify(cursor));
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
