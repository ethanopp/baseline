import type { Database } from 'bun:sqlite';
import { type GoneKind, readCursor, reconcileGone, writeCursor } from '../db';
import { hoursSince } from './hours';

type Item = Record<string, unknown>;

/**
 * Where a list stands: read up to `offset`, and `complete` once it reached the end once. A
 * newest-first list keeps offset 0 once complete; an oldest-first one keeps where it ended.
 * `reconciledAt` is when the list was last read whole (a complete read); a cursor without it is due.
 */
type WalkCursor = { offset: number; complete: boolean; reconciledAt?: string };

/**
 * Oldest-first runs re-read this many items before the saved offset, so deleting up to this many
 * between runs cannot hide a new item.
 */
const TAIL_OVERLAP = 20;

/**
 * Hours after a complete read before a run reads the whole list again. Under a day, so with the
 * default 6-hour schedule a list is read whole once a day and a deletion shows within about a day.
 */
const RECONCILE_EVERY_HOURS = 20;

/**
 * Whether a stream last read whole at `reconciledAt` (undefined: never) is due a whole read again.
 * The one cadence for every reconciled stream: walkList's lists and Oura's range passes.
 */
export function reconcileDue(reconciledAt: string | undefined, now: Date): boolean {
  return reconciledAt === undefined || hoursSince(reconciledAt, now) >= RECONCILE_EVERY_HOURS;
}

export type PagedList = {
  source: string;
  /** The cursor's stream and the raw records' kind; each item is known by its `id`. */
  stream: string;
  /** The record family each item is, so a complete read can mark the stored ones it no longer lists. */
  gone: GoneKind;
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
 *
 * Once a day (RECONCILE_EVERY_HOURS after the last complete read) a run reads a complete list whole,
 * from offset 0 to the end without stopping early. A run is a complete read when it started at 0,
 * reached the end, listed something, and listed as many distinct items as the vendor's last total
 * (a deletion during the read shifts items across pages and breaks the count). Only then, in the
 * last page's transaction, are stored items it did not list marked gone at the source, listed ones
 * unmarked, and `reconciledAt` stamped. A run that throws hides nothing and stays due.
 */
export async function walkList(db: Database, list: PagedList, now: Date): Promise<void> {
  const { source, stream } = list;
  const saved = readCursor<WalkCursor>(db, source, stream) ?? { offset: 0, complete: false };
  const known = db.query<{ n: number }, [string, string, string]>(
    'SELECT count(*) AS n FROM raw_records WHERE source = ? AND kind = ? AND vendor_id = ?',
  );
  const isKnown = (item: Item) => (known.get(source, stream, String(item.id))?.n ?? 0) > 0;
  const due = saved.complete && reconcileDue(saved.reconciledAt, now);
  const listed = new Set<string>();
  let lastTotal: number | null = null;

  /**
   * Stores a page and writes the cursor. `whole` is true on the last page of a run that read from
   * offset 0 to the end; when its count holds it is a complete read, reconciled in the same step.
   */
  const commit = (items: Item[], cursor: { offset: number; complete: boolean }, whole: boolean) => {
    for (const item of items) listed.add(String(item.id));
    const proof = whole && listed.size > 0 && (lastTotal === null || listed.size === lastTotal);
    db.transaction(() => {
      list.store(items);
      if (proof) reconcileGone(db, { source, kind: list.gone, stream, listed, at: now });
      writeCursor(db, source, stream, { ...cursor, reconciledAt: proof ? now.toISOString() : saved.reconciledAt });
    })();
  };

  if (list.order === 'newest-first') {
    let offset = saved.complete ? 0 : saved.offset;
    const fromStart = offset === 0;
    for (;;) {
      const { items, total } = await list.fetchPage(offset);
      if (total !== null) lastTotal = total;
      const early = saved.complete && !due && items.every(isKnown);
      const next = offset + items.length;
      const done = items.length === 0 || (total !== null && next >= total) || early;
      commit(items, done ? { offset: 0, complete: true } : { offset: next, complete: false }, done && fromStart && !early);
      if (done) return;
      offset = next;
    }
  }

  let offset = due ? 0 : Math.max(0, saved.offset - TAIL_OVERLAP);
  let anchored = offset === 0;
  let fromStart = offset === 0;
  for (;;) {
    const { items, total } = await list.fetchPage(offset);
    if (!anchored) {
      anchored = true;
      const first = items[0];
      if (first === undefined || !isKnown(first)) {
        offset = 0;
        fromStart = true;
        continue;
      }
    }
    if (total !== null) lastTotal = total;
    const next = offset + items.length;
    const done = items.length === 0 || (total !== null && next >= total);
    commit(items, { offset: next, complete: done || saved.complete }, done && fromStart);
    if (done) return;
    offset = next;
  }
}
