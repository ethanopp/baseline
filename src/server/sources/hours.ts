/**
 * Whole hours since an ISO time, rounded down: the one rule for "synced <n> hours ago"
 * and `bun run stats`. No imports, so the browser bundle can use it.
 */
export function hoursSince(iso: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(iso)) / 3_600_000);
}
