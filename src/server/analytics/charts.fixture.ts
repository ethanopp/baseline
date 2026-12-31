import type { Database } from 'bun:sqlite';
import { addDays, replaceStrengthSets, upsertMovement, upsertRaw, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import type { SourceId } from '../sources';

/**
 * The charts the Cardio fixture never draws: Tonal movements with a year of sets (the Strength
 * page's movement chart) and a Peloton ride with a stored performance graph and heart rate (its
 * sheet's performance charts and heart rate zones). The fit check (`bun run fit`) opens both and checks each chart is drawn as
 * wide as it is shown; charts.fixture.test.ts keeps both non-empty.
 */

/** Sunday 27 December 2026, server-local noon (the Cardio fixture's day). */
export const NOW = new Date(2026, 11, 27, 12);
const TODAY = '2026-12-27';
export const CONNECTED: SourceId[] = ['tonal', 'peloton'];
/** The ride whose sheet has performance charts. */
export const RIDE = 'fit-ride';

const MOVEMENTS = [
  { id: 'fit-bench', name: 'Bench Press', muscleGroups: ['Chest', 'Triceps'], startKg: 50 },
  { id: 'fit-row', name: 'Bent Over Row', muscleGroups: ['Back'], startKg: 40 },
];

/** Seed the fixture into an empty database. */
export function seedCharts(db: Database): void {
  writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 170 } });
  for (const source of CONNECTED) {
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, new Date(2026, 0, 1).toISOString());
  }
  for (const m of MOVEMENTS)
    upsertMovement(db, { source: 'tonal', vendorId: m.id, name: m.name, muscleGroups: m.muscleGroups, equipment: null });
  // A workout every two weeks for a year, each a little heavier.
  for (let w = 0; w < 26; w++) {
    const startedAt = new Date(`${addDays(TODAY, -14 * (25 - w))}T07:00:00`).toISOString();
    replaceStrengthSets(
      db,
      'tonal',
      `fit-lift-${w}`,
      MOVEMENTS.map((m) => ({
        movementId: m.id,
        startedAt,
        weightKg: m.startKg + w * 0.5,
        volumeKg: (m.startKg + w * 0.5) * 16,
        reps: 8,
        oneRepMaxKg: (m.startKg + w * 0.5) * 1.25,
        durationS: 30,
      })),
    );
  }
  const seconds = Array.from({ length: 360 }, (_, i) => i * 5);
  const heartRate = seconds.map((s): [number, number] => [s, Math.round(120 + s / 60)]);
  const startedAt = new Date(`${addDays(TODAY, -1)}T07:00:00`).toISOString();
  upsertWorkoutSummary(db, {
    source: 'peloton',
    vendorId: RIDE,
    startedAt,
    endedAt: new Date(Date.parse(startedAt) + 1800_000).toISOString(),
    kind: 'cycling',
    workoutType: 'cardio',
    name: '30 min Ride',
    durationS: 1800,
    calories: null,
    distanceM: 15000,
    avgHr: 140,
    maxHr: null,
    output: 300,
    effort: null,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg: null,
    hrSeries: heartRate,
    intensity: null,
  });
  upsertRaw(db, {
    source: 'peloton',
    kind: 'performance_graph',
    vendorId: RIDE,
    payload: {
      seconds_since_pedaling_start: seconds,
      metrics: [
        { slug: 'output', values: seconds.map((s) => Math.round(160 + 40 * Math.sin(s / 120))) },
        { slug: 'heart_rate', values: heartRate.map(([, bpm]) => bpm) },
      ],
    },
    fetchedAt: NOW,
  });
}
