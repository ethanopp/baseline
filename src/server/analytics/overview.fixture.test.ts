import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { bodyPage } from './body';
import { cardioEffort } from './cardio';
import { NOW } from './cardio.fixture';
import { movementList, movementProgress } from './movements';
import { muscleMap } from './muscles';
import { kpiTiles } from './overview';
import { CONNECTED, seedOverview } from './overview.fixture';
import { strengthPage } from './strength';
import { HISTORY_PAGE, workoutHistory } from './workouts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures these pages on this fixture; a part it leaves empty would
// measure nothing. One test, as seeding takes most of its time.
test('the fit fixture fills every part of the Overview, Body, Movements, Strength and Workout History', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
  dirs.push(dir);
  const db = openDb(dir);
  seedOverview(db);
  const [latest, last30] = kpiTiles(db, CONNECTED, NOW);
  expect(latest?.tiles.map((t) => t.id)).toEqual([
    'sleepScore',
    'readiness',
    'activityScore',
    'weight',
    'bodyFat',
    'muscleMass',
    'boneMass',
    'strengthScore',
  ]);
  expect(last30?.tiles.map((t) => t.id)).toEqual(['workouts', 'trainingTime', 'volume']);
  for (const t of [...(latest?.tiles ?? []), ...(last30?.tiles ?? [])]) {
    expect([t.id, t.value !== null, t.change !== null]).toEqual([t.id, true, true]);
  }
  expect(muscleMap(db, CONNECTED, NOW)?.reading).toMatchObject({ state: 'used', levels: 'mixed' });
  expect(cardioEffort(db, CONNECTED, NOW)?.weeks.length).toBeGreaterThanOrEqual(12);

  expect(bodyPage(db, CONNECTED, NOW).measures.map((m) => m.id)).toEqual(['weight', 'bodyFat', 'muscleMass', 'boneMass']);

  const movements = movementList(db, CONNECTED);
  expect(movements).toHaveLength(40);
  expect(movementProgress(db, CONNECTED, movements[0]?.id ?? '', NOW, '1y')?.points.length).toBeGreaterThanOrEqual(2);

  const strength = strengthPage(db, CONNECTED, NOW);
  expect(strength.scores?.tiles).toHaveLength(4);
  expect(strength.scores?.muscles?.groups.flatMap((g) => g.muscles)).toHaveLength(12);
  expect(strength.training?.['90d'].volumeBy?.groups).toHaveLength(12);
  expect(strength.workouts).toHaveLength(20);

  const history = workoutHistory(db, CONNECTED, NOW, { type: null, source: null, limit: HISTORY_PAGE });
  expect([history.workouts.length, history.more]).toEqual([HISTORY_PAGE, true]);
  db.close();
});
