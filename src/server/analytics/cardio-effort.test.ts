import { describe, expect, test } from 'bun:test';
import type { MaxHeartRate } from '../settings';
import {
  EFFORT,
  type EffortContext,
  type EffortInput,
  effortMaxHrOn,
  heartRateScore,
  restingHrOn,
  withSamples,
  workoutEffort,
} from './cardio-effort';
import { coverage, HR_SAMPLE_MAX_S } from './hr-samples';

/** Made-up samples only: one every `every` seconds over [0, seconds), all at `bpm`. */
const steady = (seconds: number, every: number, bpm: number): [number, number][] =>
  Array.from({ length: seconds / every }, (_, i) => [i * every, bpm]);

/** The formula by hand for `minutes` at one heart rate reserve. */
const byHand = (minutes: number, hrr: number) =>
  EFFORT.scale * (minutes * Math.max(hrr - EFFORT.floor, 0) * Math.exp(EFFORT.growth * hrr)) ** EFFORT.power;

// Resting 60 and max 200: HRR = (bpm − 60) / 140, so 158 bpm is HRR 0.7.
const REST = 60;
const MAX = 200;
const MAX_200: MaxHeartRate = { kind: 'max', bpm: MAX };
const ctx = (over: Partial<EffortContext> = {}): EffortContext => ({
  maxHeartRate: MAX_200,
  resting: [],
  samplesBetween: () => [],
  ...over,
});
const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
const workout = (over: Partial<EffortInput> = {}): EffortInput => ({
  startedAt: noon('2026-06-10'),
  durationS: 1800,
  workoutType: 'cardio',
  kind: 'cycling',
  intensity: null,
  hrSeries: null,
  ...over,
});
/** An effort, its value to 9 places so float noise does not count. */
const r9 = (e: { value: number; estimated: boolean } | null) => e && { ...e, value: Math.round(e.value * 1e9) / 1e9 };
const estimate = (minutes: number) => EFFORT.strengthEstimate.perMinute * minutes + EFFORT.strengthEstimate.plus;

describe('heartRateScore', () => {
  test('30 minutes of 5 s samples at HRR 0.7 is the formula by hand (about 45.4)', () => {
    const score = heartRateScore(steady(1800, 5, 158), 1800, REST, MAX);
    expect(score).toBeCloseTo(byHand(30, 0.7), 10);
    expect(score).toBeCloseTo(45.4, 1);
  });

  test('HRR is limited to 0..1, and at or below the floor a sample adds nothing', () => {
    expect(heartRateScore(steady(600, 5, 230), 600, REST, MAX)).toBeCloseTo(byHand(10, 1), 10);
    expect(heartRateScore(steady(600, 5, 40), 600, REST, MAX)).toBe(0);
    // HRR 0.1357 (79 bpm) is under the 0.1425 floor; 80 bpm (0.1429) is just over it.
    expect(heartRateScore(steady(600, 5, 79), 600, REST, MAX)).toBe(0);
    expect(heartRateScore(steady(600, 5, 80), 600, REST, MAX)).toBeGreaterThan(0);
  });

  test('a sample lasts until the next, at most HR_SAMPLE_MAX_S', () => {
    const gap: [number, number][] = [
      [0, 158],
      [600, 158],
    ];
    expect(heartRateScore(gap, 1200, REST, MAX)).toBeCloseTo(byHand((2 * HR_SAMPLE_MAX_S) / 60, 0.7), 10);
  });

  test("never past the workout's end, and nothing before the first sample", () => {
    const late: [number, number][] = [
      [300, 158],
      [310, 158],
    ];
    // 300–310 s, then 310 s to the 330 s end: 30 s.
    expect(heartRateScore(late, 330, REST, MAX)).toBeCloseTo(byHand(0.5, 0.7), 10);
  });

  test('no samples, or max not above resting: no score', () => {
    expect(heartRateScore([], 1800, REST, MAX)).toBeNull();
    expect(heartRateScore(steady(60, 5, 158), 60, 70, 70)).toBeNull();
  });
});

describe('coverage', () => {
  test('the share of the workout the samples cover; 0 without a duration', () => {
    expect(coverage(steady(900, 60, 120), 1800)).toBe(0.5);
    expect(coverage(steady(900, 60, 120), null)).toBe(0);
    expect(coverage([], 1800)).toBe(0);
  });
});

describe('workoutEffort', () => {
  test('cardio with heart rate: the score, not estimated', () => {
    expect(r9(workoutEffort(workout({ hrSeries: steady(1800, 5, 158) }), ctx()))).toEqual(r9({ value: byHand(30, 0.7), estimated: false }));
  });

  test('cardio covered by samples for a quarter of its length or more is scored from heart rate', () => {
    // A sample a minute over the first 15 of 60 minutes: exactly a quarter.
    const quarter = workout({ durationS: 3600, hrSeries: steady(900, 60, 158) });
    expect(r9(workoutEffort(quarter, ctx()))).toEqual(r9({ value: byHand(15, 0.7), estimated: false }));
  });

  test('cardio covered for under a quarter, without samples or without a max heart rate is estimated', () => {
    // Samples every 12 s to 804 s, the last lasting 60 s: 864 s, 24% of 60 minutes. A 60-minute moderate ride is 20 × 2^0.77.
    const thin = workout({ durationS: 3600, hrSeries: steady(816, 12, 158) });
    expect(coverage(thin.hrSeries ?? [], 3600)).toBeCloseTo(0.24, 10);
    const hour = { value: 20 * 2 ** 0.77, estimated: true };
    expect(r9(workoutEffort(thin, ctx()))).toEqual(r9(hour));
    expect(r9(workoutEffort(workout({ durationS: 3600 }), ctx()))).toEqual(r9(hour));
    const full = workout({ durationS: 3600, hrSeries: steady(3600, 5, 158) });
    expect(r9(workoutEffort(full, ctx({ maxHeartRate: null })))).toEqual(r9(hour));
  });

  test('cardio without a duration is not scored', () => {
    expect(workoutEffort(workout({ durationS: null }), ctx())).toBeNull();
    expect(workoutEffort(workout({ durationS: null, hrSeries: steady(1800, 5, 158) }), ctx())).toBeNull();
  });

  test('the estimate by hand: the row for its kind and intensity, times (minutes ÷ 30) ^ 0.77', () => {
    const est = (over: Partial<EffortInput>) => workoutEffort(workout(over), ctx())?.value;
    // 60 minutes walking, hard: 52 × 2^0.77 ≈ 88.7.
    expect(est({ kind: 'walking', intensity: 'hard', durationS: 3600 })).toBeCloseTo(88.7, 1);
    // 45 minutes cycling, moderate: 20 × 1.5^0.77 ≈ 27.3.
    expect(est({ kind: 'cycling', intensity: 'moderate', durationS: 2700 })).toBeCloseTo(27.3, 1);
    // 30 minutes running, easy: 45.
    expect(est({ kind: 'running', intensity: 'easy', durationS: 1800 })).toBeCloseTo(45, 10);
  });

  test('running takes the running row; walking, cycling and any other cardio the walking row', () => {
    const at30 = (kind: string, intensity: 'easy' | 'moderate' | 'hard') => workoutEffort(workout({ kind, intensity }), ctx())?.value;
    for (const intensity of ['easy', 'moderate', 'hard'] as const) {
      expect(at30('running', intensity)).toBeCloseTo(EFFORT.cardioEstimate.running[intensity], 10);
      for (const kind of ['walking', 'cycling', 'rowing']) {
        expect(at30(kind, intensity)).toBeCloseTo(EFFORT.cardioEstimate.walking[intensity], 10);
      }
    }
    expect([11, 20, 52, 45, 46]).toEqual([
      EFFORT.cardioEstimate.walking.easy,
      EFFORT.cardioEstimate.walking.moderate,
      EFFORT.cardioEstimate.walking.hard,
      EFFORT.cardioEstimate.running.easy,
      EFFORT.cardioEstimate.running.moderate,
    ]);
  });

  test('no Oura intensity counts as moderate', () => {
    expect(workoutEffort(workout({ kind: 'running', intensity: null }), ctx())).toEqual({ value: 46, estimated: true });
    expect(workoutEffort(workout({ kind: 'walking', intensity: null }), ctx())).toEqual({ value: 20, estimated: true });
  });

  test('a type that is neither cardio nor strength is scored from heart rate only', () => {
    expect(workoutEffort(workout({ workoutType: 'other' }), ctx())).toBeNull();
  });

  test('strength covered by samples for half its length or more is scored from heart rate', () => {
    // A sample a minute over the first 15 of 30 minutes: exactly half.
    const half = workout({ workoutType: 'strength', hrSeries: steady(900, 60, 158) });
    expect(r9(workoutEffort(half, ctx()))).toEqual(r9({ value: byHand(15, 0.7), estimated: false }));
  });

  test('strength covered for under half is estimated from its length and marked so', () => {
    // One minute short of half.
    const under = workout({ workoutType: 'strength', hrSeries: steady(840, 60, 158) });
    expect(workoutEffort(under, ctx())).toEqual({ value: estimate(30), estimated: true });
    expect(estimate(30)).toBeCloseTo(19.5, 10);
    expect(workoutEffort(workout({ workoutType: 'strength' }), ctx())).toEqual({ value: estimate(30), estimated: true });
  });

  test('strength that heart rate cannot score (no max) is estimated; without a duration it is not scored', () => {
    const full = workout({ workoutType: 'strength', hrSeries: steady(1800, 5, 158) });
    expect(workoutEffort(full, ctx({ maxHeartRate: null }))).toEqual({ value: estimate(30), estimated: true });
    expect(workoutEffort(workout({ workoutType: 'strength', durationS: null }), ctx())).toBeNull();
  });

  test("resting heart rate comes from the workout's day", () => {
    // Resting 88: HRR (158 − 88) / 112 = 0.625.
    const resting = [{ day: '2026-06-10', value: 88 }];
    expect(workoutEffort(workout({ hrSeries: steady(1800, 5, 158) }), ctx({ resting }))?.value).toBeCloseTo(byHand(30, 0.625), 10);
  });
});

describe('restingHrOn', () => {
  const days = (values: number[], from = 1) =>
    values.map((value, i) => ({ day: `2026-06-${String(from + i).padStart(2, '0')}`, value }));

  test('the median of the last 14 values up to the day; later days are not read', () => {
    // Days 1–20 hold 101..120; up to day 16 the last 14 are days 3–16 (103..116): median 109.5.
    const values = days(Array.from({ length: 20 }, (_, i) => 101 + i));
    expect(restingHrOn(values, '2026-06-16')).toBe(109.5);
    // Odd count: days 1–3 (101, 102, 103).
    expect(restingHrOn(values, '2026-06-03')).toBe(102);
  });

  test('60 when there is no value up to the day', () => {
    expect(restingHrOn([], '2026-06-16')).toBe(EFFORT.restingFallback);
    expect(restingHrOn(days([50], 20), '2026-06-16')).toBe(60);
  });
});

describe('effortMaxHrOn', () => {
  test('the number set, else 208 − 0.7 × age on the day', () => {
    expect(effortMaxHrOn(MAX_200, '2026-06-10')).toBe(200);
    expect(effortMaxHrOn(null, '2026-06-10')).toBeNull();
    const birthday: MaxHeartRate = { kind: 'birthday', date: '1986-06-05' };
    expect(effortMaxHrOn(birthday, '2026-06-04')).toBeCloseTo(208 - 0.7 * 39, 10);
    expect(effortMaxHrOn(birthday, '2026-06-05')).toBeCloseTo(208 - 0.7 * 40, 10);
  });
});

describe('withSamples', () => {
  const row = (over: { avgHr?: number | null; hrSeries?: [number, number][] | null } = {}) => ({
    startedAt: '2026-06-10T12:00:00.000Z',
    endedAt: '2026-06-10T12:30:00.000Z',
    avgHr: null,
    hrSeries: null,
    ...over,
  });
  const samples: [number, number][] = [
    [0, 100],
    [300, 120],
  ];

  test('a workout with no samples takes those between its start and end, and their mean as avg heart rate', () => {
    let asked: number[] = [];
    const filled = withSamples(row(), ctx({ samplesBetween: (a, b) => ((asked = [a, b]), samples) }));
    expect(asked).toEqual([Date.parse('2026-06-10T12:00:00.000Z'), Date.parse('2026-06-10T12:30:00.000Z')]);
    expect(filled).toMatchObject({ hrSeries: samples, avgHr: 110 });
    expect(withSamples(row({ avgHr: 130 }), ctx({ samplesBetween: () => samples })).avgHr).toBe(130);
  });

  test('its own samples are kept; with none to take it is unchanged', () => {
    const own = row({ hrSeries: [[0, 150]], avgHr: 150 });
    expect(withSamples(own, ctx({ samplesBetween: () => samples }))).toBe(own);
    const bare = row();
    expect(withSamples(bare, ctx())).toBe(bare);
  });
});
