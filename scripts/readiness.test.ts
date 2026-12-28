import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { READINESS_LEVELS, READINESS_MAX_AGE_MS } from '../src/server/analytics/muscle-load';
import { openDb } from '../src/server/db';
import type { SourceContext } from '../src/server/sources';
import { tonalAdapter } from '../src/server/sources/tonal';
import { FAKE_TONAL_PASSWORD, FAKE_TONAL_READINESS, FAKE_TONAL_USERNAME, fakeTonal } from '../src/server/sources/tonal.fake';
import { NO_READING, renderReadiness } from './readiness';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-readiness-cmd-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SYNCED_AT = new Date('2026-06-15T12:00:00Z');

async function synced() {
  const fake = fakeTonal();
  const ctx: SourceContext = { db: openDb(tempDir()), env: {}, fetch: fake.fetch, now: () => SYNCED_AT, sleep: async () => {} };
  await tonalAdapter.connect.connectWithCredentials(ctx, { username: FAKE_TONAL_USERNAME, password: FAKE_TONAL_PASSWORD });
  await tonalAdapter.sync(ctx);
  return ctx.db;
}

const level = (score: number) =>
  score >= READINESS_LEVELS.fresh ? 'fresh' : score >= READINESS_LEVELS.recovering ? 'recovering' : 'fatigued';

describe('bun run readiness', () => {
  test('with no reading stored it says so in one plain line', () => {
    expect(renderReadiness(openDb(tempDir()))).toBe(NO_READING);
  });

  test("after a sync it prints when it was read and each muscle's score and level", async () => {
    const db = await synced();
    const r = FAKE_TONAL_READINESS;
    expect(renderReadiness(db, new Date('2026-06-15T15:30:00Z')).split('\n')).toEqual([
      'read: 2026-06-15T12:00:00.000Z (3h ago)',
      `chest: ${r.Chest} ${level(r.Chest)}`,
      `shoulders: ${r.Shoulders} ${level(r.Shoulders)}`,
      `biceps: ${r.Biceps} ${level(r.Biceps)}`,
      `triceps: ${r.Triceps} ${level(r.Triceps)}`,
      'forearms: no reading',
      `abs: ${r.Abs} ${level(r.Abs)}`,
      `obliques: ${r.Obliques} ${level(r.Obliques)}`,
      `quads: ${r.Quads} ${level(r.Quads)}`,
      `back: ${r.Back} ${level(r.Back)}`,
      `glutes: ${r.Glutes} ${level(r.Glutes)}`,
      `hamstrings: ${r.Hamstrings} ${level(r.Hamstrings)}`,
      `calves: ${r.Calves} ${level(r.Calves)}`,
    ]);
  });

  test('an old reading is marked as not trusted', async () => {
    const db = await synced();
    const later = new Date(SYNCED_AT.getTime() + READINESS_MAX_AGE_MS + 3_600_000);
    const hours = READINESS_MAX_AGE_MS / 3_600_000;
    expect(renderReadiness(db, later).split('\n')[0]).toBe(
      `read: 2026-06-15T12:00:00.000Z (${hours + 1}h ago), older than ${hours}h: not trusted`,
    );
  });

  test('names Tonal sends that the app does not know are listed as not counted', async () => {
    const db = await synced();
    db.run("INSERT INTO muscle_readiness (source, muscle, score, read_at) VALUES ('tonal', 'Serratus', 70, '2026-06-15T12:00:00.000Z')");
    expect(renderReadiness(db, SYNCED_AT).split('\n').at(-1)).toBe('not counted: Serratus 70');
  });

  test('it writes nothing', async () => {
    const db = await synced();
    const before = db.query('SELECT total_changes() AS n').get();
    renderReadiness(db, SYNCED_AT);
    expect(db.query('SELECT total_changes() AS n').get()).toEqual(before);
  });
});
