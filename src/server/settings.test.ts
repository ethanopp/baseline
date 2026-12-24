import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db';
import { parseSettingsPatch, readSettings } from './settings';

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
    expect(readSettings(db)).toEqual({ units: 'lb', measureSources: {} });
  });

  test('measure sources are kept as stored when shaped as lists of names, ignored otherwise', () => {
    const db = openDb(tempDir());
    db.run(`INSERT INTO settings (key, value) VALUES ('measureSources', '{"sleepScore":["withings","oura"]}')`);
    expect(readSettings(db).measureSources).toEqual({ sleepScore: ['withings', 'oura'] });
    db.run(`UPDATE settings SET value = '{"sleepScore":"withings"}' WHERE key = 'measureSources'`);
    expect(readSettings(db).measureSources).toEqual({});
  });

  test('a change must name known settings with valid values', () => {
    expect(parseSettingsPatch({ units: 'kg' })).toEqual({ ok: true, patch: { units: 'kg' } });
    for (const bad of [{ units: 'stone' }, 'kg', null, [], { colour: 'red' }, {}]) {
      expect(parseSettingsPatch(bad).ok).toBe(false);
    }
  });
});
