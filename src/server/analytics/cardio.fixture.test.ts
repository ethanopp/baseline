import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { cardioPage, cardioSignals } from './cardio';
import { CONNECTED, NOW, seedCardio } from './cardio.fixture';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures the page on this fixture; a card it leaves empty would measure nothing.
test('the fit fixture fills every card of the Cardio page, with types to filter by', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
  dirs.push(dir);
  const db = openDb(dir);
  seedCardio(db);
  const page = cardioPage(db, CONNECTED, NOW);
  // Run, Walk and Ride only: the row, the bike bootcamp and the elliptical show under All alone.
  expect(page.filter.types).toEqual([
    { key: 'run', label: 'Run' },
    { key: 'walk', label: 'Walk' },
    { key: 'bike', label: 'Ride' },
  ]);
  expect(page.figures['30d'].workouts.every((t) => t.value !== null && t.change !== null)).toBe(true);
  expect(page.figures['30d'].body.map((t) => t.id)).toEqual(['restingHeartRate']);
  expect(page.lines['90d'].perBeat.length).toBeGreaterThanOrEqual(2);
  expect(page.effort?.weeks.length).toBeGreaterThanOrEqual(12);
  // Two real lines: last year's is under way by March, not flat until the fixture starts.
  expect(page.distance.map((y) => y.year)).toEqual([2026, 2025]);
  for (const y of page.distance) expect(y.points.find((p) => p.day === '2026-03-01')?.value).toBeGreaterThan(0);
  expect(page.heartRateZones['30d'].totalS).toBeGreaterThan(0);
  const signals = cardioSignals(db, CONNECTED, NOW)?.signals;
  expect(signals?.map((s) => s.id)).toEqual(['restingHeartRate', 'hrv']);
  expect(signals?.every((s) => s.points.at(-1)?.range)).toBe(true);
  db.close();
});
