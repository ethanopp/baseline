import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { MUSCLES, muscleChoiceOf } from '../muscles';
import { readSettings } from '../settings';
import { muscleNames } from './muscles';
import { CONNECTED } from './overview.fixture';
import { KINDS, NAMES, seedLongLists } from './settings.fixture';
import { workoutKinds } from './workout-records';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The fit check (`bun run fit`) measures Settings on this fixture; lists that fit their cards would
// not show they scroll there. One test, as seeding takes most of its time.
test('the long-lists fit fixture gives Settings long workout types and muscle names lists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-fit-'));
  dirs.push(dir);
  const db = openDb(dir);
  seedLongLists(db);
  expect(workoutKinds(db, CONNECTED).length).toBeGreaterThanOrEqual(KINDS);
  const owner = readSettings(db).muscleNames;
  const names = muscleNames(db, CONNECTED).map((n) => muscleChoiceOf(n.label, owner));
  // Settings opens on the first muscle with names.
  expect(MUSCLES.find((m) => names.includes(m.id))?.id).toBe('chest');
  expect(names.filter((c) => c === 'chest').length).toBeGreaterThanOrEqual(NAMES);
  expect(names.filter((c) => c === null).length).toBeGreaterThanOrEqual(NAMES);
  db.close();
});
