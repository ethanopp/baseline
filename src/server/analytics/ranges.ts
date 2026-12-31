import { addDays } from '../db';

/** The date filter's choices (design.md): the last this-many days, today included, or all time. */
export const RANGES = [
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '1y', label: '1 year', days: 365 },
  { id: 'all', label: 'All time', days: null },
] as const;

export type RangeId = (typeof RANGES)[number]['id'];

/** The range the page's date filter starts at. */
export const DEFAULT_RANGE: RangeId = '90d';

/** A range choice as an answer carries it, with its server-local first day (null for all time). */
export type CardRange = { id: RangeId; label: string; since: string | null };

/** The server-local first day of a range ending `today`; null for all time. */
export function rangeSince(today: string, id: RangeId): string | null {
  const days = RANGES.find((r) => r.id === id)?.days ?? null;
  return days === null ? null : addDays(today, -(days - 1));
}

/**
 * The first day of the period of the same length just before the range ending `today`, which runs up
 * to the day before the range's own first day; null for all time, which has none.
 */
export function previousSince(today: string, id: RangeId): string | null {
  const days = RANGES.find((r) => r.id === id)?.days ?? null;
  return days === null ? null : addDays(today, -(2 * days - 1));
}

/** Every range choice for a given today, in display order. */
export function cardRanges(today: string): CardRange[] {
  return RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r.id) }));
}

/** The rows on or after a range's first day, in their order; every row when it is null (all time). */
export const inRange = <T extends { day: string }>(rows: readonly T[], since: string | null): T[] =>
  rows.filter((r) => since === null || r.day >= since);

export type RangeQuery = { ok: true; range: RangeId } | { ok: false; error: string };

/** A request's `range`: one of RANGES' ids, DEFAULT_RANGE when absent. */
export function parseRange(q?: string): RangeQuery {
  if (!q) return { ok: true, range: DEFAULT_RANGE };
  const r = RANGES.find((x) => x.id === q);
  return r ? { ok: true, range: r.id } : { ok: false, error: `Unknown range: ${q}` };
}

/** `build` for each range, by its id: how an answer carries a figure for every range at once. */
export const perRange = <T>(ranges: readonly CardRange[], build: (range: CardRange) => T) =>
  Object.fromEntries(ranges.map((r) => [r.id, build(r)])) as Record<RangeId, T>;
