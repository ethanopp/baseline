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
  test('a score at a cutoff takes that level; just below it, the next one down', () => {
    expect(readinessLevelOf(READINESS_LEVELS.fresh)).toBe('fresh');
    expect(readinessLevelOf(READINESS_LEVELS.fresh - 0.5)).toBe('recovering');
    expect(readinessLevelOf(READINESS_LEVELS.recovering)).toBe('recovering');
    expect(readinessLevelOf(READINESS_LEVELS.recovering - 0.5)).toBe('fatigued');
    expect(readinessLevelOf(0)).toBe('fatigued');
    expect(readinessLevelOf(100)).toBe('fresh');
  });

  // Fixed scores on purpose: a test computed from the cutoffs cannot notice a wrong cutoff.
  test('scores well inside each level read as the Tonal app shows them', () => {
    expect([20, 45, 55, 90].map(readinessLevelOf)).toEqual(['fatigued', 'recovering', 'recovering', 'fresh']);
  });
});

describe('muscleReadiness', () => {
  test('is null when no reading is stored', () => {
    expect(muscleReadiness(openDb(tempDir()), NOW)).toBeNull();
  });

  test("reads Tonal's names into the twelve muscles with the owner's choices, the lower score for a shared muscle", () => {
    const db = openDb(tempDir());
    // The owner counts Serratus as chest, and ignores Abs.
    writeSettings(db, { muscleNames: { serratus: 'chest', abs: 'ignore' } });
    replaceMuscleReadiness(
      db,
      'tonal',
      [
        { muscle: 'Chest', score: READINESS_LEVELS.fresh },
        { muscle: 'Serratus', score: READINESS_LEVELS.recovering },
        { muscle: 'Quadriceps', score: READINESS_LEVELS.recovering - 1 },
        { muscle: 'Abs', score: 100 },
        { muscle: 'Neck', score: 50 },
      ],
      READ_AT,
    );
    const r = muscleReadiness(db, NOW);
    expect(r?.readAt).toBe(READ_AT);
    expect(r?.stale).toBe(false);
    expect(r?.muscles.map((m) => m.id)).toEqual(MUSCLES.map((m) => m.id));
    const byId = Object.fromEntries((r?.muscles ?? []).map((m) => [m.id, [m.score, m.level]]));
    expect(byId.chest).toEqual([READINESS_LEVELS.recovering, 'recovering']);
    expect(byId.quads).toEqual([READINESS_LEVELS.recovering - 1, 'fatigued']);
    expect(byId.abs).toEqual([null, null]);
    expect(byId.forearms).toEqual([null, null]);
    expect(r?.notCounted).toEqual([
      { name: 'Abs', score: 100 },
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
