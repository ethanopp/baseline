import type { Database } from 'bun:sqlite';
import { readCursor, writeCursor } from '../db';

type Item = Record<string, unknown>;

/** Where a list stands: mid-walk at `offset`, or `complete` once it reached the end once. */
type WalkCursor = { offset: number; complete: boolean };

export type NewestFirstList = {
  source: string;
  /** The cursor's stream and the raw records' kind; each item is known by its `id`. */
  stream: string;
  /** One page from `offset`, newest first, with the list's length when the vendor says it; an empty page is the end. */
  fetchPage(offset: number): Promise<{ items: Item[]; total: number | null }>;
  /** Stores a page as received; it runs in the same transaction as the cursor write. */
  store(items: Item[]): void;
};

/**
 * Every item of a vendor's newest-first list, a page at a time with the cursor saved per page. Until
 * the walk has reached the end once, a run resumes at the saved offset. After that each run walks
 * from the newest and stops at the first page with nothing new. Items that arrive mid-walk only
 * push older ones later, so some are fetched twice and none are skipped.
 */
export async function walkNewestFirst(db: Database, list: NewestFirstList): Promise<void> {
  const { source, stream } = list;
  const saved = readCursor<WalkCursor>(db, source, stream) ?? { offset: 0, complete: false };
  const known = db.query<{ n: number }, [string, string, string]>(
    'SELECT count(*) AS n FROM raw_records WHERE source = ? AND kind = ? AND vendor_id = ?',
  );
  let offset = saved.complete ? 0 : saved.offset;
  for (;;) {
    const { items, total } = await list.fetchPage(offset);
    const nothingNew = items.every((a) => (known.get(source, stream, String(a.id))?.n ?? 0) > 0);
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
