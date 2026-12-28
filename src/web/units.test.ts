import { expect, test } from 'bun:test';
import { formatPace } from './units';

test('a pace reads per km in kg and per mile in lb, to whole seconds', () => {
  // 0.3 s/m is 300 s per km, 482.8 s per mile.
  expect(formatPace(0.3, 'kg')).toBe('5:00 /km');
  expect(formatPace(0.3, 'lb')).toBe('8:03 /mi');
  expect(formatPace(0.3121, 'kg')).toBe('5:12 /km');
});

test('seconds that round up to 60 carry into the minute', () => {
  expect(formatPace(0.3599, 'kg')).toBe('6:00 /km');
  expect(formatPace(0.3594, 'kg')).toBe('5:59 /km');
});
