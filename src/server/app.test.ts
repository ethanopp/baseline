import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app';
import { daysUsed, openDb } from './db';
import { ADAPTERS, SOURCES, type SourceAdapter, type SourceEnv, type SourceId, type SourceStatus } from './sources';
import { withingsAdapter } from './sources/withings';
import { FAKE_OURA_ENV, type FakeOuraOptions, fakeOura } from './sources/oura.fake';
import { FAKE_WITHINGS_ENV, fakeWithings } from './sources/withings.fake';

const dirs: string[] = [];
const cleanups: (() => unknown)[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-app-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const undo of cleanups.splice(0).reverse()) await undo();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function ctxFor(db: Database, env: SourceEnv = {}, fake = fakeWithings({ now: () => NOW })) {
  return { db, env, fetch: fake.fetch, now: () => NOW };
}

/** Connect → approve (the fake) → back at the callback, carrying the state cookie. */
async function connect(app: ReturnType<typeof createApp>, code = 'good-code', id: SourceId = 'withings'): Promise<Response> {
  const start = await app.request(`/api/sources/${id}/connect`);
  const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
  const cookie = (start.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return app.request(`/api/sources/${id}/callback?code=${code}&state=${state}`, { headers: { cookie } });
}

async function statusOf(app: ReturnType<typeof createApp>, id: SourceId): Promise<SourceStatus | undefined> {
  const sources = (await (await app.request('/api/sources')).json()) as SourceStatus[];
  return sources.find((s) => s.id === id);
}

/** Polls the statuses, as the screen does, until that source's sync has ended. */
async function syncEnded(app: ReturnType<typeof createApp>, id: SourceId): Promise<SourceStatus | undefined> {
  const until = Date.now() + 5_000;
  for (;;) {
    const status = await statusOf(app, id);
    if (!status?.syncing) return status;
    if (Date.now() > until) throw new Error(`the ${id} sync did not end`);
    await Bun.sleep(10);
  }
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
    expect((await app.request('/api/sources/tonal/connect')).status).toBe(404);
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
    const withings = await syncEnded(app, 'withings');
    expect(withings).toMatchObject({ connected: true, lastError: null, lastSuccessfulSyncAt: NOW.toISOString() });
    db.close();

    const again = createApp(ctxFor(openDb(dir), FAKE_WITHINGS_ENV, fake));
    const weights = (await (await again.request('/api/weights')).json()) as unknown[];
    expect(weights).toHaveLength(30);
    const sources = (await (await again.request('/api/sources')).json()) as SourceStatus[];
    expect(sources.find((s) => s.id === 'withings')?.connected).toBe(true);
  });
});

describe('connecting Oura', () => {
  /** Both vendors' fakes behind one fetch, as the real network is. */
  function bothVendors(db: Database, ouraOpts: FakeOuraOptions = {}) {
    const withings = fakeWithings({ now: () => NOW });
    const oura = fakeOura(ouraOpts);
    const fetchBoth = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).startsWith('https://wbsapi.withings.net') ? withings.fetch(input, init) : oura.fetch(input, init)) as typeof fetch;
    const env = { ...FAKE_WITHINGS_ENV, ...FAKE_OURA_ENV };
    return { app: createApp({ db, env, fetch: fetchBoth, now: () => NOW }), oura };
  }

  test('with no credentials, connect answers 400 naming the Oura variables to add', async () => {
    const res = await createApp(ctxFor(openDb(tempDir()))).request('/api/sources/oura/connect');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ missingEnv: ['OURA_CLIENT_ID', 'OURA_CLIENT_SECRET', 'OURA_REDIRECT_URI'] });
  });

  test('connect, approve, and the first sync runs by itself and ends in a freshness line', async () => {
    const { app } = bothVendors(openDb(tempDir()));
    const start = await app.request('/api/sources/oura/connect');
    expect(start.status).toBe(302);
    expect(start.headers.get('location')).toStartWith('https://cloud.ouraring.com/oauth/authorize?');

    const back = await connect(app, 'good-code', 'oura');
    expect(back.headers.get('location')).toBe('/');
    expect(await syncEnded(app, 'oura')).toMatchObject({
      connected: true,
      lastError: null,
      lastSuccessfulSyncAt: NOW.toISOString(),
    });
  });

  test('while Oura is rate limited, Withings syncs normally and each status line is its own', async () => {
    const { app } = bothVendors(openDb(tempDir()), { rateLimitAfter: 3 });
    await connect(app, 'good-code', 'oura');
    await syncEnded(app, 'oura');
    await connect(app, 'good-code', 'withings');
    await syncEnded(app, 'withings');
    await app.request('/api/sources/withings/sync', { method: 'POST' });

    expect(await syncEnded(app, 'withings')).toMatchObject({ lastError: null, lastSuccessfulSyncAt: NOW.toISOString() });
    expect(await syncEnded(app, 'oura')).toMatchObject({
      connected: true,
      lastSuccessfulSyncAt: null,
      lastError: 'Oura rate limit reached; the sync resumes where it stopped next time',
    });
  });
});

describe('syncing on demand', () => {
  /**
   * Stand in a connected adapter for Oura whose vendor answers only when released, so a
   * sync can be made to run as long as a test likes. Released at cleanup, so no run leaks.
   */
  function slowVendor(db: Database) {
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    const vendor = { calls: 0, release };
    const before = ADAPTERS.oura;
    const sync: SourceAdapter['sync'] = async () => {
      vendor.calls++;
      await answered;
      return { message: null };
    };
    ADAPTERS.oura = { ...withingsAdapter, id: 'oura', requiredEnv: [], sync };
    cleanups.push(() => {
      release();
      ADAPTERS.oura = before;
    });
    db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run('oura', NOW.toISOString());
    return vendor;
  }

  /** The POST, or a failure after 1 s: a sync that is waited for fails the test, not hangs it. */
  async function pressSync(app: ReturnType<typeof createApp>): Promise<SourceStatus | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('POST /sync waited for the sync')), 1_000);
    });
    const res = await Promise.race([app.request('/api/sources/oura/sync', { method: 'POST' }), timeout]).finally(
      () => clearTimeout(timer),
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as SourceStatus[]).find((s) => s.id === 'oura');
  }

  test('Sync answers at once while a slow sync runs, then shows the result', async () => {
    const db = openDb(tempDir());
    const vendor = slowVendor(db);
    const app = createApp(ctxFor(db));

    const pressed = { syncing: true, lastError: null, lastSuccessfulSyncAt: null };
    expect(await pressSync(app)).toMatchObject(pressed);
    // Pressed again during the run: answers at once and joins it.
    expect(await pressSync(app)).toMatchObject(pressed);
    expect(vendor.calls).toBe(1);

    vendor.release();
    expect(await syncEnded(app, 'oura')).toMatchObject({
      syncing: false,
      lastError: null,
      lastSuccessfulSyncAt: NOW.toISOString(),
    });
  });

});
