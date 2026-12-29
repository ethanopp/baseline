import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { cardioEffort } from './cardio';
import { NOW } from './cardio.fixture';
import { muscleMap } from './muscles';
import { kpiTiles } from './overview';
import { CONNECTED, seedOverview } from './overview.fixture';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures the Overview on this fixture; a part it leaves empty would measure nothing.
test('the fit fixture fills every part of the Overview', () => {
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
  db.close();
});
