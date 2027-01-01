import { describe, expect, test } from 'bun:test';
import { timeInZones, workoutZones, zoneBounds, zoneMaxHrOn, zoneOf } from './cardio-zones';

describe('zone bounds', () => {
  // Made-up birthdays, one for each age Oura's app was read at on 2026-06-14; the bounds are what it shows.
  test.each([
    [20, '2006-06-14', [0, 97, 116, 135, 155, 174]],
    [35, '1991-06-14', [0, 91, 109, 128, 146, 164]],
    [50, '1976-06-14', [0, 86, 103, 121, 138, 155]],
    [70, '1956-06-14', [0, 79, 95, 111, 127, 143]],
  ])('at %i, from a birthday: 208 − 0.7 × age rounded down, and zones from 50, 60, 70, 80 and 90%% of it, rounded down', (_age, date, bounds) => {
    const max = zoneMaxHrOn({ kind: 'birthday', date }, '2026-06-14');
    expect(max).not.toBeNull();
    expect(zoneBounds(max ?? 0)).toEqual(bounds);
  });

  test('worked in whole numbers: 70% of 170 is 119 and of 180 is 126, where floating point would give one less', () => {
    expect(zoneBounds(170)[3]).toBe(119);
    expect(zoneBounds(180)[3]).toBe(126);
  });

  test('a max heart rate typed in Settings uses the same percentages', () => {
    expect(zoneMaxHrOn({ kind: 'max', bpm: 183 }, '2026-06-14')).toBe(183);
    expect(zoneBounds(183)).toEqual([0, 91, 109, 128, 146, 164]);
  });

  test('no setting: no max heart rate', () => {
    expect(zoneMaxHrOn(null, '2026-06-14')).toBeNull();
  });

  test('a bound is inclusive: at max 183, 90 bpm is zone 0 and 91 bpm zone 1, though 91 is under 50% of 183', () => {
    const bounds = zoneBounds(183);
    expect(zoneOf(90, bounds)).toBe(0);
    expect(zoneOf(91, bounds)).toBe(1);
    expect(zoneOf(163, bounds)).toBe(4);
    expect(zoneOf(164, bounds)).toBe(5);
  });
});

describe('timeInZones', () => {
  test('six zones, each sample placed against the bounds in bpm', () => {
    const series: [number, number][] = [
      [0, 90],
      [60, 91],
      [120, 109],
      [180, 145],
      [240, 146],
      [300, 164],
    ];
    expect(timeInZones(series, 360, 183)).toEqual([60, 60, 60, 60, 60, 60]);
  });
});

describe('workoutZones', () => {
  test('each workout against the zones of its own day: a birthday between two workouts moves the bounds', () => {
    const birthday = { kind: 'birthday', date: '1991-06-14' } as const;
    const ride = (day: string) => ({ startedAt: `${day}T12:00:00`, durationS: 60, hrSeries: [[0, 109]] as [number, number][] });
    // 34 the day before (max 184), 35 on the day (max 183).
    const before = workoutZones(ride('2026-06-13'), birthday);
    const after = workoutZones(ride('2026-06-14'), birthday);
    expect(before.zones?.map((z) => z.from)).toEqual([0, 92, 110, 128, 147, 165]);
    expect(after.zones?.map((z) => z.from)).toEqual([0, 91, 109, 128, 146, 164]);
    // 109 bpm is zone 2 at 35 but only zone 1 at 34.
    expect(before.zones?.map((z) => z.seconds)).toEqual([0, 60, 0, 0, 0, 0]);
    expect(after.zones?.map((z) => z.seconds)).toEqual([0, 0, 60, 0, 0, 0]);
  });
});
