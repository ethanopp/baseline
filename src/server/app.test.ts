import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app';
import { daysUsed, openDb } from './db';
import { SOURCES } from './sources';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-app-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('app', () => {
  test('GET /health answers 200 ok', async () => {
    const res = await createApp(openDb(tempDir())).request('/health');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  test('GET /api/sources lists every source, none connected, in order', async () => {
    const res = await createApp(openDb(tempDir())).request('/api/sources');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; connected: boolean }[];
    expect(body.map((s) => s.id)).toEqual(SOURCES.map((s) => s.id));
    expect(body.every((s) => !s.connected)).toBe(true);
  });

  test('POST /api/opened records a day of use', async () => {
    const db = openDb(tempDir());
    const res = await createApp(db).request('/api/opened', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(daysUsed(db)).toBe(1);
  });

  test('POST /api/opened answers 500 when the write fails', async () => {
    const db = openDb(tempDir());
    const app = createApp(db);
    db.close();
    const error = console.error;
    console.error = () => {};
    try {
      const res = await app.request('/api/opened', { method: 'POST' });
      expect(res.status).toBe(500);
    } finally {
      console.error = error;
    }
  });

  test('unknown /api routes are 404, not the UI', async () => {
    const dir = tempDir();
    await Bun.write(join(dir, 'index.html'), '<html>ui</html>');
    const app = createApp(openDb(tempDir()), { staticDir: dir });
    expect((await app.request('/api/nope')).status).toBe(404);
    const page = await app.request('/');
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('<html>ui</html>');
  });
});
