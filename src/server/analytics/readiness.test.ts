import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, replaceMuscleReadiness } from '../db';
import { MUSCLES } from '../muscles';
import { writeSettings } from '../settings';
import { READINESS_LEVELS, READINESS_MAX_AGE_MS, readinessLevelOf } from './muscle-load';
import { muscleReadiness } from './readiness';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-readiness-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const READ_AT = '2026-06-15T09:00:00.000Z';

describe('readinessLevelOf', () => {
  // Fixed scores on purpose: a test computed from the cutoffs cannot notice a wrong cutoff.
  test('30 or less is fatigued, above 30 to 60 recovering, above 60 fresh', () => {
    expect([0, 30].map(readinessLevelOf)).toEqual(['fatigued', 'fatigued']);
    expect([30.5, 60].map(readinessLevelOf)).toEqual(['recovering', 'recovering']);
    expect([60.5, 100].map(readinessLevelOf)).toEqual(['fresh', 'fresh']);
  });
});

describe('muscleReadiness', () => {
  test('is null when no reading is stored', () => {
    expect(muscleReadiness(openDb(tempDir()), NOW)).toBeNull();
  });

  test("reads Tonal's names into the eleven muscles with the owner's choices, the lower score for a shared muscle", () => {
    const db = openDb(tempDir());
    // The owner counts Serratus as chest, and ignores Abs.
    writeSettings(db, { muscleNames: { serratus: 'chest', abs: 'ignore' } });
    replaceMuscleReadiness(
      db,
      'tonal',
      [
        { muscle: 'Chest', score: READINESS_LEVELS.fresh + 1 },
        { muscle: 'Serratus', score: READINESS_LEVELS.recovering + 1 },
        { muscle: 'Quadriceps', score: READINESS_LEVELS.recovering },
        { muscle: 'Abs', score: 100 },
        { muscle: 'Neck', score: 50 },
        { muscle: 'Forearms', score: 10 },
      ],
      READ_AT,
    );
    const r = muscleReadiness(db, NOW);
    expect(r?.readAt).toBe(READ_AT);
    expect(r?.stale).toBe(false);
    expect(r?.muscles.map((m) => m.id)).toEqual(MUSCLES.map((m) => m.id));
    const byId = Object.fromEntries((r?.muscles ?? []).map((m) => [m.id, [m.score, m.level]]));
    expect(byId.chest).toEqual([READINESS_LEVELS.recovering + 1, 'recovering']);
    expect(byId.quads).toEqual([READINESS_LEVELS.recovering, 'fatigued']);
    expect(byId.abs).toEqual([null, null]);
    // Tonal's eleven: a Forearms reading counts toward no muscle.
    expect(r?.muscles).toHaveLength(11);
    expect(byId.forearms).toBeUndefined();
    expect(r?.notCounted).toEqual([
      { name: 'Abs', score: 100 },
      { name: 'Forearms', score: 10 },
      { name: 'Neck', score: 50 },
    ]);
  });

  test('a reading older than the limit is stale; one at the limit is not', () => {
    const db = openDb(tempDir());
    replaceMuscleReadiness(db, 'tonal', [{ muscle: 'Chest', score: 90 }], READ_AT);
    const at = (ms: number) => new Date(Date.parse(READ_AT) + ms);
    expect(muscleReadiness(db, at(READINESS_MAX_AGE_MS))?.stale).toBe(false);
    expect(muscleReadiness(db, at(READINESS_MAX_AGE_MS + 1))?.stale).toBe(true);
  });
});
