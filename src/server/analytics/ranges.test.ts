import { expect, test } from 'bun:test';
import { DEFAULT_RANGE, inRange, parseRange, previousSince, RANGES, rangeSince } from './ranges';

test("each range starts the right number of days back, today included; all time has no start", () => {
  expect(RANGES.map((r) => [r.id, rangeSince('2026-06-15', r.id)])).toEqual([
    ['30d', '2026-05-17'],
    ['90d', '2026-03-18'],
    ['1y', '2025-06-16'],
    ['all', null],
  ]);
});

test('the period before is as long as the range and ends the day before it starts; all time has none', () => {
  expect(RANGES.map((r) => [r.id, previousSince('2026-06-15', r.id)])).toEqual([
    ['30d', '2026-04-17'],
    ['90d', '2025-12-18'],
    ['1y', '2024-06-16'],
    ['all', null],
  ]);
});

test("the rows in a range: its first day is in, the day before is out; all time keeps every row", () => {
  const rows = ['2026-05-16', '2026-05-17', '2026-06-15'].map((day) => ({ day }));
  expect(inRange(rows, '2026-05-17')).toEqual(rows.slice(1));
  expect(inRange(rows, null)).toEqual(rows);
});

test('the range query: a known id, the default when absent, an error otherwise', () => {
  expect(parseRange(undefined)).toEqual({ ok: true, range: DEFAULT_RANGE });
  expect(parseRange('90d')).toEqual({ ok: true, range: '90d' });
  expect(parseRange('2y')).toEqual({ ok: false, error: 'Unknown range: 2y' });
});
