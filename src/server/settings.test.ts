import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db';
import { parseSettingsPatch, readSettings, writeSettings } from './settings';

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
  test('with nothing saved, weights are in pounds', () => {
    expect(readSettings(openDb(tempDir()))).toEqual({ units: 'lb' });
  });

  test('a saved choice is returned and survives closing and reopening the file', () => {
    const dir = tempDir();
    const db = openDb(dir);
    expect(writeSettings(db, { units: 'kg' })).toEqual({ units: 'kg' });
    db.close();
    const again = openDb(dir);
    expect(readSettings(again)).toEqual({ units: 'kg' });
    again.close();
  });

  test('a stored value that fails its check, or a key nobody knows, reads as the default', () => {
    const db = openDb(tempDir());
    db.run(`INSERT INTO settings (key, value) VALUES ('units', '"stone"'), ('later', '1')`);
    expect(readSettings(db)).toEqual({ units: 'lb' });
  });

  test('a change must name known settings with valid values', () => {
    expect(parseSettingsPatch({ units: 'kg' })).toEqual({ ok: true, patch: { units: 'kg' } });
    for (const bad of [{ units: 'stone' }, 'kg', null, [], { colour: 'red' }, {}]) {
      expect(parseSettingsPatch(bad).ok).toBe(false);
    }
  });
});
