import { describe, expect, test } from 'bun:test';
import { CARDIO_ZONES, HR_SAMPLE_MAX_S, heartRateEffort, pointsPerMinute, sampleSeconds, timeInZones } from './cardio-zones';

const [{ perMinute: Z1 }, { perMinute: Z2 }, { perMinute: Z3 }, { perMinute: Z4 }] = CARDIO_ZONES;
const MAX = 200;
/** A sample every `every` seconds over [0, seconds), all at `bpm`. */
const steady = (seconds: number, every: number, bpm: number): [number, number][] =>
  Array.from({ length: seconds / every }, (_, i) => [i * every, bpm]);

describe('pointsPerMinute', () => {
  test("Peloton's zones by percent of max heart rate; each lower bound is inclusive", () => {
    expect(pointsPerMinute(129, MAX)).toBe(Z1); // 64.5%
    expect(pointsPerMinute(130, MAX)).toBe(Z2); // 65%
    expect(pointsPerMinute(149, MAX)).toBe(Z2);
    expect(pointsPerMinute(150, MAX)).toBe(Z3); // 75%
    expect(pointsPerMinute(169, MAX)).toBe(Z3);
    expect(pointsPerMinute(170, MAX)).toBe(Z4); // 85%
    expect(pointsPerMinute(195, MAX)).toBe(Z4); // 97.5%: Peloton's zone 5 earns the same
  });
});

describe('heartRateEffort', () => {
  test('dense samples over 10 minutes in one zone give 10 minutes at its rate', () => {
    expect(heartRateEffort(steady(600, 5, 160), 600, MAX)).toBeCloseTo(10 * Z3, 10);
  });

  test('a gap longer than HR_SAMPLE_MAX_S counts only HR_SAMPLE_MAX_S', () => {
    const effort = heartRateEffort(
      [
        [0, 160],
        [600, 160],
      ],
      1200,
      MAX,
    );
    expect(effort).toBeCloseTo(((2 * HR_SAMPLE_MAX_S) / 60) * Z3, 10);
  });

  test('nothing before the first sample or past the duration', () => {
    // From 300 s to the 330 s end: 30 s, whatever the sample after it says.
    const effort = heartRateEffort(
      [
        [300, 160],
        [400, 190],
      ],
      330,
      MAX,
    );
    expect(effort).toBeCloseTo((30 / 60) * Z3, 10);
  });

  test('no samples, no score', () => {
    expect(heartRateEffort([], 1800, MAX)).toBeNull();
  });
});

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
    expect(pointsPerMinute(190, MAX)).toBe(2.4);
  });

  test('a gap longer than HR_SAMPLE_MAX_S counts only HR_SAMPLE_MAX_S; a sample past the duration adds nothing', () => {
    expect(
      timeInZones(
        [
          [0, 160],
          [600, 160],
          [1300, 190],
        ],
        1200,
        MAX,
      ),
    ).toEqual([0, 0, 2 * HR_SAMPLE_MAX_S, 0, 0]);
  });

  test('the effort score is the same sample seconds at each zone rate', () => {
    const series: [number, number][] = [
      [0, 120],
      [30, 155],
      [200, 180],
      [210, 195],
    ];
    const seconds = sampleSeconds(series, 240);
    expect(seconds).toEqual([30, HR_SAMPLE_MAX_S, 10, 30]);
    const zones = timeInZones(series, 240, MAX);
    const effort = zones.reduce((sum, s, i) => sum + (s / 60) * (CARDIO_ZONES[i]?.perMinute ?? 0), 0);
    expect(heartRateEffort(series, 240, MAX)).toBeCloseTo(effort, 10);
  });
});
