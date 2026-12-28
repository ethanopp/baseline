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
  expect(page.filter.types.map((t) => t.key).sort()).toEqual(['cycling', 'running', 'walking']);
  expect(page.last30.workouts.every((t) => t.value !== null && t.change !== null)).toBe(true);
  expect(page.last30.body.map((t) => t.id)).toEqual(['restingHeartRate']);
  expect(page.lines['90d'].perBeat.length).toBeGreaterThanOrEqual(2);
  expect(page.effort?.weeks.length).toBeGreaterThanOrEqual(12);
  expect(page.workouts.length).toBeGreaterThanOrEqual(6);
  expect(page.heartRateZones.totalS).toBeGreaterThan(0);
  expect(cardioSignals(db, CONNECTED, NOW)?.signals.map((s) => s.id)).toEqual(['restingHeartRate', 'hrv']);
  db.close();
});
