import type { Database } from 'bun:sqlite';
import { addDays, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';

/**
 * A full Cardio page: about six months of Peloton rides, runs and walks with output, distance,
 * heart rate and samples, Oura's own walks (so the strip splits its figures by source, as real data
 * from both does), and Oura's resting heart rate and HRV. The fit check (`bun run fit`)
 * renders it; cardio.fixture.test.ts keeps every card of it non-empty.
 */

/** Sunday 27 December 2026, server-local noon. */
export const NOW = new Date(2026, 11, 27, 12);
const TODAY = '2026-12-27';
export const CONNECTED: SourceId[] = ['oura', 'peloton'];

/** Samples every 5 s over `minutes`, rising from `from` bpm to `to` bpm. */
const ramp = (minutes: number, from: number, to: number): [number, number][] =>
  Array.from({ length: (minutes * 60) / 5 }, (_, i) => [i * 5, Math.round(from + ((to - from) * i * 5) / (minutes * 60))]);

type Session = { source: SourceId; kind: string; minutes: number; outputKj: number | null; metresPerMin: number | null; bpm: number };

/** A week's sessions, by weekday offset from Sunday; a little stronger each week. */
const WEEK: [number, Session][] = [
  [0, { source: 'oura', kind: 'walking', minutes: 40, outputKj: null, metresPerMin: 90, bpm: 100 }],
  [1, { source: 'peloton', kind: 'cycling', minutes: 30, outputKj: 300, metresPerMin: 500, bpm: 145 }],
  [2, { source: 'peloton', kind: 'running', minutes: 30, outputKj: 250, metresPerMin: 170, bpm: 155 }],
  [3, { source: 'peloton', kind: 'walking', minutes: 45, outputKj: null, metresPerMin: 95, bpm: 105 }],
  [4, { source: 'peloton', kind: 'cycling', minutes: 45, outputKj: 420, metresPerMin: 480, bpm: 140 }],
  [5, { source: 'peloton', kind: 'running', minutes: 20, outputKj: 170, metresPerMin: 180, bpm: 158 }],
  [6, { source: 'peloton', kind: 'cycling', minutes: 20, outputKj: 210, metresPerMin: 520, bpm: 150 }],
];

/** Seed the fixture into an empty database. */
export function seedCardio(db: Database): void {
  for (const source of CONNECTED) {
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, new Date(2026, 0, 1).toISOString());
  }
  writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
  const weeks = 26;
  for (let w = weeks; w >= 0; w--) {
    const sunday = addDays(TODAY, -7 * w);
    const gain = 1 + (weeks - w) * 0.008;
    for (const [offset, s] of WEEK) {
      const day = addDays(sunday, offset);
      if (day > TODAY) continue;
      const startedAt = new Date(`${day}T07:00:00`).toISOString();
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
  for (let d = 200; d >= 0; d--) {
    const day = addDays(TODAY, -d);
    upsertDailyScores(db, { source: 'oura', day, restingHr: 54 + d * 0.01 - (d % 5) * 0.4, hrv: 42 + (200 - d) * 0.03 + (d % 3) });
  }
}
