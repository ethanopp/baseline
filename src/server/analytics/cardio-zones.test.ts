import { describe, expect, test } from 'bun:test';
import { CARDIO_ZONES, HR_SAMPLE_MAX_S, heartRateEffort, pointsPerMinute } from './cardio-zones';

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

  test('nothing before the first sample or past the duration; samples are taken in time order', () => {
    // From 300 s to the 330 s end: 30 s, whatever the samples after it say.
    const effort = heartRateEffort(
      [
        [320, 160],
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

  test("one 30-minute ride: Oura's sparse samples score lower than Peloton's dense graph (to confirm on real data)", () => {
    const peloton = heartRateEffort(steady(1800, 5, 160), 1800, MAX);
    const ouraSeries = steady(1800, 300, 160);
    const oura = heartRateEffort(ouraSeries, 1800, MAX);
    expect(peloton).toBeCloseTo(30 * Z3, 10);
    expect(oura).toBeCloseTo(((ouraSeries.length * HR_SAMPLE_MAX_S) / 60) * Z3, 10);
    expect(oura ?? 0).toBeLessThan(peloton ?? 0);
  });
});
