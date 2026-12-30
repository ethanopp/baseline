import type { Database } from 'bun:sqlite';
import { addDays, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';

/**
 * A full Cardio page: two years (so 1 year and all time differ, and last year's distance is real) of Peloton rides, runs
 * and walks with output, distance, heart rate and samples, Oura's own workouts (so both sources lead workouts, as real data from
 * both does), kinds in no filter family (a row, a bike bootcamp, the elliptical) and a second kind
 * in each of two families (indoor cycling, hiking), and Oura's resting heart rate and HRV. The fit
 * check (`bun run fit`) renders it; cardio.fixture.test.ts keeps every card of it non-empty.
 */

/** Sunday 27 December 2026, server-local noon. */
export const NOW = new Date(2026, 11, 27, 12);
const TODAY = '2026-12-27';
export const CONNECTED: SourceId[] = ['oura', 'peloton'];

/** Samples every 5 s over `minutes`, rising from `from` bpm to `to` bpm. */
const ramp = (minutes: number, from: number, to: number): [number, number][] =>
  Array.from({ length: (minutes * 60) / 5 }, (_, i) => [i * 5, Math.round(from + ((to - from) * i * 5) / (minutes * 60))]);

type Session = { source: SourceId; kind: string; hour: number; minutes: number; outputKj: number | null; metresPerMin: number | null; bpm: number };

/** A week's sessions, by weekday offset from Sunday; a little stronger each week. */
const WEEK: [number, Session][] = [
  [0, { source: 'oura', kind: 'walking', hour: 7, minutes: 40, outputKj: null, metresPerMin: 90, bpm: 100 }],
  [1, { source: 'peloton', kind: 'cycling', hour: 7, minutes: 30, outputKj: 300, metresPerMin: 500, bpm: 145 }],
  [2, { source: 'peloton', kind: 'running', hour: 7, minutes: 30, outputKj: 250, metresPerMin: 170, bpm: 155 }],
  [2, { source: 'oura', kind: 'elliptical', hour: 18, minutes: 30, outputKj: null, metresPerMin: null, bpm: 130 }],
  [3, { source: 'peloton', kind: 'walking', hour: 7, minutes: 45, outputKj: null, metresPerMin: 95, bpm: 105 }],
  [3, { source: 'peloton', kind: 'caesar', hour: 18, minutes: 20, outputKj: 180, metresPerMin: 240, bpm: 150 }],
  [4, { source: 'peloton', kind: 'cycling', hour: 7, minutes: 45, outputKj: 420, metresPerMin: 480, bpm: 140 }],
  [4, { source: 'peloton', kind: 'bike_bootcamp', hour: 18, minutes: 30, outputKj: 200, metresPerMin: null, bpm: 148 }],
  [5, { source: 'peloton', kind: 'running', hour: 7, minutes: 20, outputKj: 170, metresPerMin: 180, bpm: 158 }],
  [5, { source: 'oura', kind: 'indoorCycling', hour: 18, minutes: 30, outputKj: null, metresPerMin: null, bpm: 138 }],
  [6, { source: 'peloton', kind: 'cycling', hour: 7, minutes: 20, outputKj: 210, metresPerMin: 520, bpm: 150 }],
  [6, { source: 'oura', kind: 'hiking', hour: 18, minutes: 60, outputKj: null, metresPerMin: 70, bpm: 115 }],
];

/** Seed the fixture into an empty database, in one transaction: a commit per row takes seconds. */
export function seedCardio(db: Database): void {
  db.transaction(() => seed(db))();
}

function seed(db: Database): void {
  for (const source of CONNECTED) {
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, new Date(2024, 11, 1).toISOString());
  }
  writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
  const weeks = 104;
  for (let w = weeks; w >= 0; w--) {
    const sunday = addDays(TODAY, -7 * w);
    const gain = 1 + (weeks - w) * 0.0035;
    for (const [offset, s] of WEEK) {
      const day = addDays(sunday, offset);
      if (day > TODAY) continue;
      const startedAt = new Date(`${day}T${String(s.hour).padStart(2, '0')}:00:00`).toISOString();
      const durationS = s.minutes * 60;
      upsertWorkoutSummary(db, {
        source: s.source,
        vendorId: `fit-${day}-${s.kind}`,
        startedAt,
        endedAt: new Date(Date.parse(startedAt) + durationS * 1000).toISOString(),
        kind: s.kind,
        workoutType: 'cardio',
        name: `${s.minutes} min ${s.kind[0]?.toUpperCase()}${s.kind.slice(1)}`,
        durationS,
        calories: null,
        distanceM: s.metresPerMin === null ? null : Math.round(s.metresPerMin * s.minutes * gain),
        avgHr: s.bpm,
        maxHr: null,
        output: s.outputKj === null ? null : Math.round(s.outputKj * gain),
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: ramp(s.minutes, s.bpm - 25, s.bpm + 20),
        intensity: null,
      });
    }
  }
  for (let d = 420; d >= 0; d--) {
    const day = addDays(TODAY, -d);
    upsertDailyScores(db, { source: 'oura', day, restingHr: 54 + d * 0.005 - (d % 5) * 0.4, hrv: 42 + (420 - d) * 0.015 + (d % 3) });
  }
}
