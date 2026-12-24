import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app';
import { daysUsed, openDb } from './db';
import { SOURCES, type SourceEnv, type SourceStatus } from './sources';
import { FAKE_WITHINGS_ENV, fakeWithings } from './sources/withings.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-app-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function ctxFor(db: Database, env: SourceEnv = {}, fake = fakeWithings({ now: () => NOW })) {
  return { db, env, fetch: fake.fetch, now: () => NOW };
}

/** Connect → approve (the fake) → back at the callback, carrying the state cookie. */
async function connect(app: ReturnType<typeof createApp>, code = 'good-code'): Promise<Response> {
  const start = await app.request('/api/sources/withings/connect');
  const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
  const cookie = (start.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return app.request(`/api/sources/withings/callback?code=${code}&state=${state}`, { headers: { cookie } });
}

describe('app', () => {
  test('GET /health answers 200 ok', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/health');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  test('GET /api/sources lists every source, none connected, in order', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/api/sources');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; connected: boolean }[];
    expect(body.map((s) => s.id)).toEqual(SOURCES.map((s) => s.id));
    expect(body.every((s) => !s.connected)).toBe(true);
  });

  test('POST /api/opened records a day of use', async () => {
    const db = openDb(tempDir());
    const res = await createApp(ctxFor(db)).request('/api/opened', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(daysUsed(db)).toBe(1);
  });

  test('POST /api/opened answers 500 when the write fails', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db));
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
    const app = createApp(ctxFor(openDb(tempDir())), { staticDir: dir });
    expect((await app.request('/api/nope')).status).toBe(404);
    const page = await app.request('/');
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('<html>ui</html>');
  });
});

describe('connecting Withings', () => {
  test('the callback answers HEAD and a bare GET with 200, for the registration check', async () => {
    const app = createApp(ctxFor(openDb(tempDir())));
    expect((await app.request('/api/sources/withings/callback', { method: 'HEAD' })).status).toBe(200);
    const get = await app.request('/api/sources/withings/callback');
    expect(get.status).toBe(200);
    expect(await get.text()).toBe('ok');
  });

  test('with no credentials, connect answers 400 naming the variables to add', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/api/sources/withings/connect');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      missingEnv: ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'],
    });
  });

  test('sources without an adapter have no connect route', async () => {
    const app = createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV));
    expect((await app.request('/api/sources/oura/connect')).status).toBe(404);
    expect((await app.request('/api/sources/nope/sync', { method: 'POST' })).status).toBe(404);
  });

  test('with credentials, connect redirects to Withings and sets a state cookie', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV)).request('/api/sources/withings/connect');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe('https://account.withings.com/oauth2_user/authorize2');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`oauth_state=${location.searchParams.get('state')}`);
    expect(cookie).toContain('HttpOnly');
  });

  test('a callback whose state does not match is refused and connects nothing', async () => {
    const db = openDb(tempDir());
    const app = createApp(ctxFor(db, FAKE_WITHINGS_ENV));
    const res = await app.request('/api/sources/withings/callback?code=good-code&state=forged', {
      headers: { cookie: 'oauth_state=real' },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toStartWith('/?connect_error=');
    expect(db.query('SELECT count(*) AS n FROM connections').get()).toEqual({ n: 0 });
  });

  test('a refused approval comes back as connect_error', async () => {
    const fake = fakeWithings({ now: () => NOW, denyCode: 'denied' });
    const app = createApp(ctxFor(openDb(tempDir()), FAKE_WITHINGS_ENV, fake));
    const res = await connect(app, 'denied');
    expect(decodeURIComponent(res.headers.get('location') ?? '')).toContain('Withings: invalid code');
  });

  test('connect, sync, and the 30 newest weights are still there after a restart', async () => {
    const dir = tempDir();
    const fake = fakeWithings({ now: () => NOW });
    const db = openDb(dir);
    const app = createApp(ctxFor(db, FAKE_WITHINGS_ENV, fake));

    const back = await connect(app);
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/');

    const synced = await app.request('/api/sources/withings/sync', { method: 'POST' });
    expect(synced.status).toBe(200);
    const withings = ((await synced.json()) as SourceStatus[]).find((s) => s.id === 'withings');
    expect(withings).toMatchObject({ connected: true, lastError: null, lastSuccessfulSyncAt: NOW.toISOString() });
    db.close();

    const again = createApp(ctxFor(openDb(dir), FAKE_WITHINGS_ENV, fake));
    const weights = (await (await again.request('/api/weights')).json()) as { measuredAt: string; kg: number }[];
    expect(weights).toHaveLength(30);
    expect(weights[0]).toMatchObject({ measuredAt: '2026-06-01T08:00:00.000Z', kg: 80 });
    expect(weights.map((w) => w.measuredAt)).toEqual(weights.map((w) => w.measuredAt).toSorted().reverse());
    const sources = (await (await again.request('/api/sources')).json()) as SourceStatus[];
    expect(sources.find((s) => s.id === 'withings')?.connected).toBe(true);
  });
});
