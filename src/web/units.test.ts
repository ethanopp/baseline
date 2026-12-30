import { expect, test } from 'bun:test';
import { formatPace, formatTrainingTime } from './units';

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

test('a training time reads in minutes until it rounds to an hour, then in hours', () => {
  expect([0, 2520, 3569, 3570, 45_000].map(formatTrainingTime)).toEqual(['0 min', '42 min', '59 min', '1.0 h', '12.5 h']);
});
