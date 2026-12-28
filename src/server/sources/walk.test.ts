import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, readCursor, upsertRaw, writeCursor } from '../db';
import { type PagedList, reconcileDue, walkList } from './walk';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function db() {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-walk-'));
  dirs.push(dir);
  return openDb(dir);
}

const NOW = new Date('2026-06-15T12:00:00Z');
const hoursBefore = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const PAGE = 10;

/** A vendor list over `ids`, in the given order, PAGE items a page, its total from `total` (default the true length). */
function list(
  ids: string[],
  order: PagedList['order'],
  opts: { failAt?: number; total?: (n: number) => number | null } = {},
): PagedList & { offsets: number[] } {
  const offsets: number[] = [];
  return {
    source: 'test',
    stream: 'item',
    gone: 'workout',
    order,
    offsets,
    async fetchPage(offset) {
      offsets.push(offset);
      if (opts.failAt !== undefined && offset >= opts.failAt) throw new Error('HTTP 429');
      const items = ids.slice(offset, offset + PAGE).map((id) => ({ id }));
      return { items, total: opts.total ? opts.total(ids.length) : ids.length };
    },
    store: () => {},
  };
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `i-${String(i).padStart(3, '0')}`);

/** A database that has stored `stored` items and a complete cursor, as an earlier walk left it. */
function walked(stored: string[], cursor: Record<string, unknown>) {
  const d = db();
  for (const id of stored) upsertRaw(d, { source: 'test', kind: 'item', vendorId: id, payload: { id }, fetchedAt: NOW });
  writeCursor(d, 'test', 'item', cursor);
  return d;
}
const gone = (d: ReturnType<typeof db>) =>
  d
    .query<{ vendor_id: string }, []>("SELECT vendor_id FROM gone_at_source WHERE source = 'test' AND kind = 'workout' ORDER BY vendor_id")
    .all()
    .map((r) => r.vendor_id);
const mark = (d: ReturnType<typeof db>, id: string) =>
  d.run("INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES ('test', 'workout', ?, '2026-01-01T00:00:00.000Z')", [id]);

test('a stream is due a whole read when it was never read whole, or 20 hours or more after the last', () => {
  expect(reconcileDue(undefined, NOW)).toBe(true);
  expect(reconcileDue(hoursBefore(19.9), NOW)).toBe(false);
  expect(reconcileDue(hoursBefore(20), NOW)).toBe(true);
});

for (const order of ['newest-first', 'oldest-first'] as const) {
  const endOffset = (n: number) => (order === 'newest-first' ? 0 : n);

  describe(`${order}: the daily complete read`, () => {
    test('an old cursor without reconciledAt reads from 0, marks a stored item not listed, unmarks a listed one, and stamps', async () => {
      const all = ids(25);
      const d = walked(all, { offset: endOffset(25), complete: true });
      mark(d, 'i-003');
      const l = list(all.filter((id) => id !== 'i-007'), order);
      await walkList(d, l, NOW);
      expect(l.offsets).toEqual([0, 10, 20]);
      expect(gone(d)).toEqual(['i-007']);
      expect(readCursor(d, 'test', 'item')).toEqual({ offset: endOffset(24), complete: true, reconciledAt: NOW.toISOString() });
    });

    test('within 20 hours the run reads as before and changes no mark; at 20 hours it reads the whole list', async () => {
      const all = ids(25);
      const d = walked(all, { offset: endOffset(25), complete: true, reconciledAt: hoursBefore(19) });
      const l = list(all.slice(1), order);
      await walkList(d, l, NOW);
      expect(l.offsets).toEqual(order === 'newest-first' ? [0] : [5, 15]);
      expect(gone(d)).toEqual([]);
      expect(readCursor(d, 'test', 'item')).toMatchObject({ reconciledAt: hoursBefore(19) });

      const later = new Date(NOW.getTime() + 3_600_000);
      const again = list(all.slice(1), order);
      await walkList(d, again, later);
      expect(again.offsets).toEqual([0, 10, 20]);
      expect(gone(d)).toEqual(['i-000']);
      expect(readCursor(d, 'test', 'item')).toMatchObject({ reconciledAt: later.toISOString() });
    });

    test.each([
      ['a total', undefined],
      ['no total', () => null],
    ] as const)('a read with %s that throws part way marks nothing and leaves reconciledAt, so the next run is still due', async (_, total) => {
      const all = ids(25);
      const d = walked(all, { offset: endOffset(25), complete: true });
      await expect(walkList(d, list(all.slice(1), order, { failAt: 10, total }), NOW)).rejects.toThrow('HTTP 429');
      expect(gone(d)).toEqual([]);
      expect(readCursor<{ reconciledAt?: string }>(d, 'test', 'item')?.reconciledAt).toBeUndefined();
    });

    test('a read whose distinct items fall short of the total marks nothing and does not stamp', async () => {
      const all = ids(25);
      const d = walked(all, { offset: endOffset(25), complete: true });
      await walkList(d, list(all.slice(1), order, { total: (n) => n + 1 }), NOW);
      expect(gone(d)).toEqual([]);
      expect(readCursor<{ reconciledAt?: string }>(d, 'test', 'item')?.reconciledAt).toBeUndefined();
    });

    test('an empty list marks nothing', async () => {
      const d = walked(ids(5), { offset: endOffset(5), complete: true });
      await walkList(d, list([], order), NOW);
      expect(gone(d)).toEqual([]);
    });
  });
}
