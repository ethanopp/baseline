import { expect, test } from 'bun:test';
import { formatWeight } from './units';

test('a weight shows in the chosen unit, to one decimal', () => {
  expect(formatWeight(80, 'lb')).toEqual({ value: '176.4', unit: 'lb' });
  expect(formatWeight(80, 'kg')).toEqual({ value: '80.0', unit: 'kg' });
});
