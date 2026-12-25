import { addDays } from '../db';

/** The card range choices (design.md): the last this-many days, today included, or all time. */
export const RANGES = [
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '1y', label: '1 year', days: 365 },
  { id: 'all', label: 'All time', days: null },
] as const;

export type Range = (typeof RANGES)[number];
export type RangeId = Range['id'];

/** The server-local first day of a range ending `today`; null for all time. */
export function rangeSince(today: string, r: Range): string | null {
  return r.days === null ? null : addDays(today, -(r.days - 1));
}
