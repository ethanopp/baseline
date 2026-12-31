import { expect, test } from 'bun:test';
import { formatTrainingTime } from './units';

test('a training time reads in minutes until it rounds to an hour, then in hours', () => {
  expect([0, 2520, 3569, 3570, 45_000].map(formatTrainingTime)).toEqual(['0 min', '42 min', '59 min', '1.0 h', '12.5 h']);
});
