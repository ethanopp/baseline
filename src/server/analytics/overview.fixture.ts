import type { Database } from 'bun:sqlite';
import {
  addDays,
  type Region,
  replaceMuscleReadiness,
  replaceMuscleScores,
  replaceStrengthSets,
  replaceWorkoutSets,
  upsertDailyScores,
  upsertMovement,
  upsertRaw,
  upsertWorkoutSummary,
} from '../db';
import { MUSCLES, type MuscleId } from '../muscles';
import type { SourceId } from '../sources';
import { CONNECTED as CARDIO_CONNECTED, NOW, seedCardio } from './cardio.fixture';

/**
 * A full Overview: the Cardio fixture's fourteen months, plus Tonal and Withings, so the KPI bar has every
 * tile, each with a change. The muscle map has a reading for one muscle only: the others' tags are
 * marked "estimate" and wrap onto more rows, which makes a tall map. It also fills Body,
 * Strength and Workout History, with every movement's recent effort and more rows in each long list than a computer's screen holds. The
 * fit check (`bun run fit`) measures them all on it; overview.fixture.test.ts keeps every part of it non-empty. The Cardio page keeps its own fixture,
 * whose two sources cardio.fixture.test.ts pins.
 */
export const CONNECTED: SourceId[] = [...CARDIO_CONNECTED, 'tonal', 'withings'];

/** Withings' measure types, each falling or rising slowly to today: kg, or percent for body fat (6). */
const BODY = [
  { type: 1, from: 82, to: 78.4 },
  { type: 6, from: 24, to: 21.6 },
  { type: 76, from: 56, to: 58.2 },
  { type: 88, from: 3.1, to: 3.2 },
];

const DAYS = 60;
/** The day, back from today, the scale read weight alone: Body's other charts have no reading then. */
const WEIGHT_ONLY = 30;

/** Movements in every lift, one muscle group each taken in turn. */
const MOVEMENTS = Array.from({ length: 40 }, (_, i) => ({
  id: `fit-move-${i}`,
  name: `Movement ${i + 1}`,
  muscle: MUSCLES[i % MUSCLES.length]?.label ?? '',
  startKg: 20 + i,
}));

/** Movement `i`'s reps in reserve on lift `d`: mostly easy (4-5), every zone in turn (0-5), or mostly max (0). */
const reserveOf = (i: number, d: number): number => {
  const k = i + d;
  if (i % 3 === 1) return k % 6;
  if (k % 5 === 0) return 2;
  return i % 3 === 0 ? 4 + (k % 2) : 0;
};

const LOWER: readonly MuscleId[] = ['quads', 'glutes', 'hamstrings', 'calves'];
const CORE: readonly MuscleId[] = ['abs', 'obliques'];
const regionOf = (m: MuscleId): Region => (LOWER.includes(m) ? 'lower' : CORE.includes(m) ? 'core' : 'upper');

/** Seed the fixture into an empty database, in one transaction: a commit per row takes seconds. */
export function seedOverview(db: Database): void {
  db.transaction(() => seed(db))();
}

function seed(db: Database): void {
  seedCardio(db);
  for (const source of CONNECTED.filter((s) => !CARDIO_CONNECTED.includes(s))) {
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, new Date(2026, 0, 1).toISOString());
  }
  for (const m of MOVEMENTS)
    upsertMovement(db, { source: 'tonal', vendorId: m.id, name: m.name, muscleGroups: [m.muscle], equipment: null });
  const today = NOW.getTime();
  const measure = db.query(
    "INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', ?, ?, ?, ?, -2)",
  );
  for (let d = DAYS - 1; d >= 0; d--) {
    const day = addDays('2026-12-27', -d);
    const done = 1 - d / (DAYS - 1);
    // Far enough below today's to give each score a two-digit change, the widest a tile shows.
    const low = d === 0 ? 0 : 14 + (d % 5);
    upsertDailyScores(db, { source: 'oura', day, sleep: 88 - low, readiness: 86 - low, activity: 91 - low });
    upsertDailyScores(db, { source: 'withings', day, sleep: 80 - low });
    const strength = Math.round(600 + 140 * done);
    upsertDailyScores(db, {
      source: 'tonal',
      day,
      strength,
      strengthUpper: strength + 40,
      strengthLower: strength - 30,
      strengthCore: strength - 80,
    });
    const measuredAt = new Date(today - d * 86_400_000 - 5 * 3_600_000).toISOString();
    for (const { type, from, to } of d === WEIGHT_ONLY ? BODY.slice(0, 1) : BODY)
      measure.run(`fit-${day}`, type, measuredAt, Math.round((from + (to - from) * done) * 100));
    if (d % 2 === 0) continue;
    // Midday, clear of the Cardio fixture's morning and evening sessions, so nothing merges.
    const startedAt = new Date(`${day}T12:00:00`).toISOString();
    const vendorId = `fit-lift-${day}`;
    upsertWorkoutSummary(db, {
      source: 'tonal',
      vendorId,
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 2_700_000).toISOString(),
      kind: 'strength',
      workoutType: 'strength',
      name: 'Full Body Strength',
      durationS: 2700,
      calories: null,
      distanceM: null,
      avgHr: null,
      maxHr: null,
      output: null,
      effort: null,
      custom: null,
      program: null,
      exerciseCount: MUSCLES.length,
      volumeKg: Math.round(3000 + 1500 * done),
      hrSeries: null,
      intensity: null,
    });
    replaceWorkoutSets(db, 'tonal', vendorId, MUSCLES.map((m) => ({ movementId: `fit-${m.id}`, muscles: [m.id] })));
    replaceStrengthSets(
      db,
      'tonal',
      vendorId,
      MOVEMENTS.map((m, i) => {
        const weightKg = m.startKg + 10 * done;
        // Longer for the muscles listed first, so their shares of the time differ.
        const durationS = 60 - 4 * (i % MUSCLES.length);
        return { movementId: m.id, startedAt, weightKg, volumeKg: weightKg * 10, reps: 10, oneRepMaxKg: weightKg * 1.3, durationS };
      }),
    );
    // As Tonal sends it, with each set's reps in reserve, so the movement rows show effort: every third
    // movement mostly easy, the next across every zone and the next mostly max, so each tag occurs.
    upsertRaw(db, {
      source: 'tonal',
      kind: 'workout_activity',
      vendorId,
      payload: {
        id: vendorId,
        beginTime: startedAt,
        totalDuration: 2700,
        workoutSetActivity: MOVEMENTS.map((m, i) => ({ movementId: m.id, repCount: 10, repsInReserve: reserveOf(i, d) })),
      },
      fetchedAt: NOW,
    });
  }
  replaceMuscleScores(
    db,
    'tonal',
    MUSCLES.map((m, i) => ({ muscle: m.label, region: regionOf(m.id), score: 700 - 15 * i, updatedAt: NOW.toISOString() })),
  );
  replaceMuscleReadiness(db, 'tonal', [{ muscle: 'chest', score: 60 }], new Date(today - 3_600_000).toISOString());
}
