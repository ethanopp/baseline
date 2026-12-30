import { expect, test } from 'bun:test';
import { RANGES, rangeSince } from './ranges';

test("each range starts the right number of days back, today included; all time has no start", () => {
  expect(RANGES.map((r) => [r.id, rangeSince('2026-06-15', r)])).toEqual([
    ['30d', '2026-05-17'],
    ['90d', '2026-03-18'],
    ['1y', '2025-06-16'],
    ['all', null],
  ]);
});
