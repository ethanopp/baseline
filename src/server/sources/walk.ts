import type { Database } from 'bun:sqlite';
import { readCursor, writeCursor } from '../db';

type Item = Record<string, unknown>;

/**
 * Where a list stands: read up to `offset`, and `complete` once it reached the end once. A
 * newest-first list keeps offset 0 once complete; an oldest-first one keeps where it ended.
 */
type WalkCursor = { offset: number; complete: boolean };

/**
 * Oldest-first runs re-read this many items before the saved offset, so deleting up to this many
 * between runs cannot hide a new item.
 */
const TAIL_OVERLAP = 20;

export type PagedList = {
  source: string;
  /** The cursor's stream and the raw records' kind; each item is known by its `id`. */
  stream: string;
  /** The order the vendor pages the list in, as observed or as its query asks for. */
  order: 'newest-first' | 'oldest-first';
  /** One page from `offset`, in the list's `order`, with the list's length when the vendor says it; an empty page is the end. */
  fetchPage(offset: number): Promise<{ items: Item[]; total: number | null }>;
  /** Stores a page as received; it runs in the same transaction as the cursor write. */
  store(items: Item[]): void;
};

/**
 * Every item of a vendor's paged list, a page at a time with the cursor saved per page. Until the
 * walk has reached the end once, a run resumes at the saved offset.
 *
 * Newest first: once complete, each run walks from the newest and stops at the first page with
 * nothing new. Items that arrive mid-walk only push older ones later, so some are fetched twice and
 * none are skipped.
 *
 * Oldest first: new items arrive at the end, so every run reads from TAIL_OVERLAP before the saved
 * offset to the end and saves where the list ended. The first page must start on an item already
 * stored; if not, deletions moved the list by more than the overlap and the run reads it again from
 * the start.
 */
export async function walkList(db: Database, list: PagedList): Promise<void> {
  const { source, stream } = list;
  const saved = readCursor<WalkCursor>(db, source, stream) ?? { offset: 0, complete: false };
  const known = db.query<{ n: number }, [string, string, string]>(
    'SELECT count(*) AS n FROM raw_records WHERE source = ? AND kind = ? AND vendor_id = ?',
  );
  const isKnown = (item: Item) => (known.get(source, stream, String(item.id))?.n ?? 0) > 0;

  if (list.order === 'newest-first') {
    let offset = saved.complete ? 0 : saved.offset;
    for (;;) {
      const { items, total } = await list.fetchPage(offset);
      const nothingNew = items.every(isKnown);
      const next = offset + items.length;
      const done = items.length === 0 || (total !== null && next >= total) || (saved.complete && nothingNew);
      db.transaction(() => {
        list.store(items);
        writeCursor(db, source, stream, done ? { offset: 0, complete: true } : { offset: next, complete: false });
      })();
      if (done) return;
      offset = next;
    }
  }

  let offset = Math.max(0, saved.offset - TAIL_OVERLAP);
  let anchored = offset === 0;
  for (;;) {
    const { items, total } = await list.fetchPage(offset);
    if (!anchored) {
      anchored = true;
      const first = items[0];
      if (first === undefined || !isKnown(first)) {
        offset = 0;
        continue;
      }
    }
    const next = offset + items.length;
    const done = items.length === 0 || (total !== null && next >= total);
    db.transaction(() => {
      list.store(items);
      writeCursor(db, source, stream, { offset: next, complete: done || saved.complete });
    })();
    if (done) return;
    offset = next;
  }
}
