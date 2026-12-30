import { describe, expect, test } from 'bun:test';
import { timeInZones } from './cardio-zones';

const MAX = 200;

describe('timeInZones', () => {
  test('five zones; exactly 65% is the second and exactly 95% the fifth', () => {
    const series: [number, number][] = [
      [0, 129], // 64.5%
      [60, 130], // 65%
      [120, 150], // 75%
      [180, 170], // 85%
      [240, 189], // 94.5%
      [300, 190], // 95%
    ];
    expect(timeInZones(series, 360, MAX)).toEqual([60, 60, 60, 120, 60]);
  });
});
