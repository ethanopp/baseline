import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db';
import type { MuscleNames } from './muscles';
import { countsKind, kindChoicePatch, type MaxHeartRate, parseSettingsPatch, readSettings, writeSettings } from './settings';
import { WARM_UP_KEY } from './workout-types';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-settings-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('settings', () => {
  test('a stored value that fails its check, or a key nobody knows, reads as the default', () => {
    const db = openDb(tempDir());
    db.run(`INSERT INTO settings (key, value) VALUES ('units', '"stone"'), ('later', '1')`);
    expect(readSettings(db)).toEqual({ units: 'lb', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} });
  });

  test('measure sources are kept as stored when shaped as lists of names, ignored otherwise', () => {
    const db = openDb(tempDir());
    db.run(`INSERT INTO settings (key, value) VALUES ('measureSources', '{"sleepScore":["withings","oura"]}')`);
    expect(readSettings(db).measureSources).toEqual({ sleepScore: ['withings', 'oura'] });
    db.run(`UPDATE settings SET value = '{"sleepScore":"withings"}' WHERE key = 'measureSources'`);
    expect(readSettings(db).measureSources).toEqual({});
  });

  test("muscle names map name keys to one of the muscles or ignore; anything else is refused", () => {
    const accepted: MuscleNames[] = [{}, { serratus: 'chest' }, { core: 'ignore', hipflexors: 'glutes' }];
    for (const ok of accepted) {
      expect(parseSettingsPatch({ muscleNames: ok })).toEqual({ ok: true, patch: { muscleNames: ok } });
    }
    for (const bad of [{ Serratus: 'chest' }, { '': 'chest' }, { serratus: 'pecs' }, { serratus: null }, ['chest'], 'chest', null]) {
      expect(parseSettingsPatch({ muscleNames: bad }).ok).toBe(false);
    }
  });

  test('a muscle name stored as forearms, from before it was retired, is kept as stored with the other choices', () => {
    const db = openDb(tempDir());
    const stored: MuscleNames = { grip: 'forearms', pecs: 'biceps' };
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('muscleNames', ?)`, [JSON.stringify(stored)]);
    expect(readSettings(db).muscleNames).toEqual(stored);
    // The screen saves the whole object back, retired id and all.
    expect(parseSettingsPatch({ muscleNames: stored })).toEqual({ ok: true, patch: { muscleNames: stored } });
  });

  test('max heart rate is a whole bpm from 100 to 230, or a real birthday from 1900 to today, or null', () => {
    const accepted: (MaxHeartRate | null)[] = [
      { kind: 'max', bpm: 100 },
      { kind: 'max', bpm: 230 },
      { kind: 'birthday', date: '1985-02-28' },
      { kind: 'birthday', date: '1900-01-01' },
      null,
    ];
    for (const ok of accepted) {
      expect(parseSettingsPatch({ maxHeartRate: ok })).toEqual({ ok: true, patch: { maxHeartRate: ok } });
    }
    for (const bad of [
      { kind: 'max', bpm: 99 },
      { kind: 'max', bpm: 231 },
      { kind: 'max', bpm: 180.5 },
      { kind: 'max', bpm: '180' },
      { kind: 'max', bpm: 180, extra: 1 },
      { kind: 'birthday', date: '1985-02-30' },
      { kind: 'birthday', date: '1899-12-31' },
      { kind: 'birthday', date: '2999-01-01' },
      { kind: 'birthday', date: '85-02-28' },
      { kind: 'age', years: 40 },
      180,
    ]) {
      expect(parseSettingsPatch({ maxHeartRate: bad }).ok).toBe(false);
    }
  });

  test('a stored max heart rate reads back; a broken one reads as not set', () => {
    const db = openDb(tempDir());
    db.run(`INSERT INTO settings (key, value) VALUES ('maxHeartRate', '{"kind":"max","bpm":185}')`);
    expect(readSettings(db).maxHeartRate).toEqual({ kind: 'max', bpm: 185 });
    db.run(`UPDATE settings SET value = '{"kind":"max","bpm":500}' WHERE key = 'maxHeartRate'`);
    expect(readSettings(db).maxHeartRate).toBeNull();
  });

  test('excluded kinds are distinct kind keys; they round-trip as saved', () => {
    const db = openDb(tempDir());
    expect(readSettings(db).excludedKinds).toEqual([]);
    expect(parseSettingsPatch({ excludedKinds: ['walking', 'yoga'] })).toEqual({
      ok: true,
      patch: { excludedKinds: ['walking', 'yoga'] },
    });
    expect(writeSettings(db, { excludedKinds: ['walking'] }).excludedKinds).toEqual(['walking']);
    expect(readSettings(db).excludedKinds).toEqual(['walking']);
    for (const bad of ['walking', ['Walking'], ['walk ing'], ['walking', 'walking'], [1]]) {
      expect(parseSettingsPatch({ excludedKinds: bad }).ok).toBe(false);
    }
  });

  test('the minimum workout length is whole minutes from 0 to 60, 3 by default', () => {
    const db = openDb(tempDir());
    expect(readSettings(db).minWorkoutMinutes).toBe(3);
    for (const ok of [0, 1, 60]) expect(parseSettingsPatch({ minWorkoutMinutes: ok }).ok).toBe(true);
    for (const bad of [-1, 61, 2.5, '3', null]) expect(parseSettingsPatch({ minWorkoutMinutes: bad }).ok).toBe(false);
    expect(writeSettings(db, { minWorkoutMinutes: 0 }).minWorkoutMinutes).toBe(0);
  });

  test('counted kinds are distinct kind keys, like excluded kinds', () => {
    expect(readSettings(openDb(tempDir())).countedKinds).toEqual([]);
    expect(parseSettingsPatch({ countedKinds: [WARM_UP_KEY] }).ok).toBe(true);
    for (const bad of [WARM_UP_KEY, ['Warm Up'], [WARM_UP_KEY, WARM_UP_KEY]]) expect(parseSettingsPatch({ countedKinds: bad }).ok).toBe(false);
  });

  test('a warm-up counts only once ticked; an ordinary kind counts until unticked, and each choice edits its own list', () => {
    const none = { excludedKinds: [], countedKinds: [] };
    expect([countsKind(none, WARM_UP_KEY), countsKind(none, 'walking')]).toEqual([false, true]);
    expect(kindChoicePatch(none, WARM_UP_KEY, true)).toEqual({ countedKinds: [WARM_UP_KEY] });
    expect(kindChoicePatch(none, 'walking', false)).toEqual({ excludedKinds: ['walking'] });
    const chosen = { excludedKinds: ['walking'], countedKinds: [WARM_UP_KEY] };
    expect([countsKind(chosen, WARM_UP_KEY), countsKind(chosen, 'walking')]).toEqual([true, false]);
    expect(kindChoicePatch(chosen, WARM_UP_KEY, false)).toEqual({ countedKinds: [] });
    expect(kindChoicePatch(chosen, 'walking', true)).toEqual({ excludedKinds: [] });
  });

  test('a change must name known settings with valid values', () => {
    expect(parseSettingsPatch({ units: 'kg' })).toEqual({ ok: true, patch: { units: 'kg' } });
    for (const bad of [{ units: 'stone' }, 'kg', null, [], { colour: 'red' }, {}]) {
      expect(parseSettingsPatch(bad).ok).toBe(false);
    }
  });
});
