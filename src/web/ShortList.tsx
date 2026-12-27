import { useState } from 'react';
import { VISIBLE_ROWS } from './layout';

/**
 * A long list's rows: every row when it was opened for this `key`, else the first `limit`;
 * `hidden` counts the rows cut.
 */
export function shortList<T>(items: readonly T[], openFor: string | null, key: string, limit: number = VISIBLE_ROWS) {
  const rows = openFor === key ? items : items.slice(0, limit);
  return { rows, hidden: items.length - rows.length };
}

/**
 * A long list cut to its first `limit` rows until "Show all". It opens for one `key` (the chosen
 * week, day or muscle), so choosing another collapses it again.
 */
export function useShortList<T>(items: readonly T[], key: string, limit: number = VISIBLE_ROWS) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  return { ...shortList(items, openFor, key, limit), showAll: () => setOpenFor(key) };
}

/** "Show all (n)" under a cut list, n counting every row; nothing when no row is hidden. */
export function ShowAllButton({ hidden, count, onClick }: { hidden: number; count: number; onClick: () => void }) {
  if (hidden === 0) return null;
  return (
    <button type="button" className="text-button" onClick={onClick}>
      {`Show all (${count})`}
    </button>
  );
}
