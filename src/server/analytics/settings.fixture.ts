import type { Database } from 'bun:sqlite';
import { addDays, upsertMovement, upsertWorkoutSummary } from '../db';
import { nameKey } from '../muscles';
import { writeSettings } from '../settings';
import { seedOverview } from './overview.fixture';

/** How many made-up workout types, and made-up muscle names in each of Chest and Not counted: enough that no card holds them at 2000x1650. */
export const KINDS = 80;
export const NAMES = 20;

/**
 * The Overview fixture with Settings' lists longer than a computer's screen holds: 80 made-up workout
 * types, and 50 made-up muscle names, 20 of them counted toward Chest (the muscle Settings opens on), 20
 * not counted and 10 ignored. The fit check (`bun run fit`) measures Settings on it, so its long lists
 * must scroll in their cards; settings.fixture.test.ts keeps the lists long. Reuses the Overview
 * fixture's NOW and CONNECTED.
 */
export function seedLongLists(db: Database): void {
  db.transaction(() => {
    seedOverview(db);
    for (let i = 1; i <= KINDS; i++) {
      const n = String(i).padStart(2, '0');
      // 03:00, clear of the Cardio fixture's morning and evening sessions and the Overview's midday lifts, so nothing merges.
      const startedAt = new Date(`${addDays('2026-12-27', -i)}T03:00:00`).toISOString();
      upsertWorkoutSummary(db, {
        source: 'oura',
        vendorId: `fit-kind-${n}`,
        startedAt,
        endedAt: new Date(Date.parse(startedAt) + 1_200_000).toISOString(),
        kind: `fit-kind-${n}`,
        workoutType: 'other',
        name: null,
        durationS: 1200,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
      });
    }
    const names = Array.from({ length: 2 * NAMES + 10 }, (_, i) => `Made-up muscle ${String(i + 1).padStart(2, '0')}`);
    upsertMovement(db, { source: 'tonal', vendorId: 'fit-made-up', name: 'Made-up movement', muscleGroups: names, equipment: null });
    writeSettings(db, {
      muscleNames: Object.fromEntries([
        ...names.slice(0, NAMES).map((name) => [nameKey(name), 'chest' as const]),
        ...names.slice(2 * NAMES).map((name) => [nameKey(name), 'ignore' as const]),
      ]),
    });
  })();
}
