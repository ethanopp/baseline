import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { movementList, movementProgress } from './movements';
import { workoutDetail } from './workouts';
import { CONNECTED, NOW, RIDE, seedCharts } from './charts.fixture';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures these charts on this fixture; an empty one would measure nothing.
test('the charts fixture gives a movement with a progression and a ride with performance charts and heart rate zones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
  dirs.push(dir);
  const db = openDb(dir);
  seedCharts(db);
  const list = movementList(db, CONNECTED, NOW);
  expect(list.map((m) => m.name)).toEqual(['Bench Press', 'Bent Over Row']);
  expect(movementProgress(db, CONNECTED, list[0]?.id ?? '', NOW, '1y')?.points.length).toBeGreaterThanOrEqual(2);
  const ride = workoutDetail(db, CONNECTED, `peloton:${RIDE}`);
  const sections = ride?.sections ?? [];
  expect(sections.flatMap((s) => (s.kind === 'peloton' ? s.metrics.map((m) => m.slug) : []))).toEqual(['output', 'heart_rate']);
  // More than one zone has time, so the bars differ.
  expect(ride?.zones?.zones?.filter((z) => z.seconds > 0).length).toBeGreaterThan(1);
  db.close();
});
