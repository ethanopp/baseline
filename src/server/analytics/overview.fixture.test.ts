import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { bodyPage } from './body';
import { cardioEffort } from './cardio';
import { NOW } from './cardio.fixture';
import { effortByMovement } from './effort-by-movement';
import { movementList, movementProgress } from './movements';
import { muscleMap } from './muscles';
import { kpiTiles } from './overview';
import { CONNECTED, seedOverview } from './overview.fixture';
import { DEFAULT_RANGE } from './ranges';
import { strengthPage } from './strength';
import { HISTORY_PAGE, workoutHistory } from './workouts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures these pages on this fixture; a part it leaves empty would
// measure nothing. One test, as seeding takes most of its time.
test('the fit fixture fills every part of the Overview, Body, Strength and Workout History', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
  dirs.push(dir);
  const db = openDb(dir);
  seedOverview(db);
  const { sections } = kpiTiles(db, CONNECTED, NOW);
  const [latest, totals] = sections['30d'];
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
  expect(totals?.tiles.map((t) => t.id)).toEqual(['workouts', 'trainingTime', 'volume']);
  for (const t of [...(latest?.tiles ?? []), ...(totals?.tiles ?? [])]) {
    expect([t.id, t.value !== null, t.change !== null]).toEqual([t.id, true, true]);
  }
  expect(muscleMap(db, CONNECTED, NOW)?.reading).toEqual({ sourceLabel: 'Tonal', levels: 'mixed' });
  expect(cardioEffort(db, CONNECTED, NOW)?.weeks.length).toBeGreaterThanOrEqual(12);

  const body = bodyPage(db, CONNECTED, NOW).measures;
  expect(body.map((m) => m.id)).toEqual(['weight', 'bodyFat', 'muscleMass', 'boneMass']);
  // One day has a weight and nothing else, for the tip of a chart with no reading.
  const [weight, ...others] = body.map((m) => m.points.map((p) => p.day));
  for (const days of others) expect(weight?.filter((d) => !days.includes(d))).toEqual(['2026-11-27']);

  const movements = movementList(db, CONNECTED, NOW);
  expect(movements).toHaveLength(40);
  expect(movementProgress(db, CONNECTED, movements[0]?.id ?? '', NOW, '1y')?.points.length).toBeGreaterThanOrEqual(2);

  const strength = strengthPage(db, CONNECTED, NOW);
  expect(strength.scores?.tiles).toHaveLength(4);
  const muscles = strength.muscles['30d'];
  expect(muscles).toHaveLength(11);
  for (const m of muscles) expect([m.key, m.timeS > 0, m.volumeKg !== null, m.previousVolumeKg !== null]).toEqual([m.key, true, true, true]);
  expect(new Set(muscles.map((m) => m.timePct)).size).toBeGreaterThan(4);
  expect(effortByMovement(db, CONNECTED, NOW)?.movements).toHaveLength(40);

  const history = workoutHistory(db, CONNECTED, NOW, { type: null, source: null, range: DEFAULT_RANGE, limit: HISTORY_PAGE });
  expect([history.workouts.length, history.more]).toEqual([HISTORY_PAGE, true]);
  db.close();
});
