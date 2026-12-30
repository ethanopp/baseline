import { describe, expect, test } from 'bun:test';
import { CARDIO_ZONES, timeInZones, workoutZones } from './cardio-zones';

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

describe('workoutZones', () => {
  const max = { kind: 'max', bpm: MAX } as const;
  // Local noon, so the day never depends on the machine's zone.
  const startedAt = new Date(2026, 5, 13, 12).toISOString();
  /** A sample a minute at `bpm` for `minutes`. */
  const steady = (minutes: number, bpm: number) => Array.from({ length: minutes }, (_, i): [number, number] => [i * 60, bpm]);
  const inZones = (seconds: number[]) => CARDIO_ZONES.map(({ from }, i) => ({ from, seconds: seconds[i] ?? 0 }));

  test('samples over the whole workout: all of it is in zones', () => {
    const hrSeries = [...steady(10, 120), ...steady(5, 160).map(([t, bpm]): [number, number] => [t + 600, bpm])];
    expect(workoutZones({ startedAt, durationS: 900, hrSeries }, max)).toEqual({ zones: inZones([600, 0, 300]), noHeartRateS: 0, totalS: 900 });
  });

  test('what the samples leave uncovered, or all of a workout without samples, is time without heart rate', () => {
    expect(workoutZones({ startedAt, durationS: 1800, hrSeries: steady(10, 160) }, max)).toEqual({
      zones: inZones([0, 0, 600]),
      noHeartRateS: 1200,
      totalS: 1800,
    });
    expect(workoutZones({ startedAt, durationS: 1800, hrSeries: null }, max)).toEqual({ zones: inZones([]), noHeartRateS: 1800, totalS: 1800 });
    expect(workoutZones({ startedAt, durationS: null, hrSeries: null }, max)).toEqual({ zones: inZones([]), noHeartRateS: 0, totalS: 0 });
  });

  test('without a max heart rate there are no zones', () => {
    expect(workoutZones({ startedAt, durationS: 1800, hrSeries: steady(10, 160) }, null)).toEqual({ zones: null, noHeartRateS: 0, totalS: 0 });
    expect(workoutZones({ startedAt, durationS: 1800, hrSeries: null }, null)).toEqual({ zones: null, noHeartRateS: 1800, totalS: 1800 });
  });

  test("a birthday gives 220 − age on the workout's day, not the effort score's 208 − 0.7 × age", () => {
    // 60 on the day: 137 bpm is 85.6% of 160 (the fourth zone) but 82.5% of 166 (the third).
    const z = workoutZones({ startedAt, durationS: 600, hrSeries: steady(10, 137) }, { kind: 'birthday', date: '1966-06-13' });
    expect(z.zones).toEqual(inZones([0, 0, 0, 600]));
  });
});
