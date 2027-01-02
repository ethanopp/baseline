import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { serveStatic } from 'hono/serve-static';
import { EVENT_TYPES, recordEvent } from './db';
import { cardioEffort, cardioPage, cardioSignals } from './analytics/cardio';
import { activity } from './analytics/activity';
import { bodyPage } from './analytics/body';
import { muscleMap, muscleNames } from './analytics/muscles';
import { kpiTiles } from './analytics/overview';
import { strengthPage } from './analytics/strength';
import { weekly } from './analytics/weekly';
import { connectedWorkoutTypes, workoutKinds } from './analytics/workout-records';
import { mergeWorkoutsByHand, parseHistoryQuery, splitWorkout, workoutDetail, workoutHistory } from './analytics/workouts';
import { effortByMovement } from './analytics/effort-by-movement';
import { movementList, movementProgress } from './analytics/movements';
import { parseRange } from './analytics/ranges';
import { latestDaily, measureSourcesSection, parseOrder, resolvedWeights } from './analytics/measures';
import { parseSettingsPatch, readSettings, writeSettings } from './settings';
import { ADAPTERS, SOURCES, type SourceContext, type SourceId, sourceStatuses } from './sources';
import { removeConnection } from './sources/tokens';
import { syncSource } from './sync';

/** The most weight readings the screen shows. */
const MAX_WEIGHTS = 30;
const STATE_COOKIE = 'oauth_state';

function sourceId(id: string): SourceId | undefined {
  return SOURCES.find((s) => s.id === id)?.id;
}

export function createApp(ctx: SourceContext, opts: { staticDir?: string } = {}): Hono {
  const { db, env } = ctx;
  const app = new Hono();
  const connectedIds = () =>
    sourceStatuses(db, env)
      .filter((s) => s.connected)
      .map((s) => s.id);
  const section = () => measureSourcesSection(db, connectedIds());

  app.get('/health', (c) => c.text('ok'));

  app.get('/api/sources', (c) => c.json(sourceStatuses(db, env)));

  const oauth = (id: SourceId | undefined) => {
    const connect = id && ADAPTERS[id]?.connect;
    return connect && connect.kind === 'oauth' ? connect : undefined;
  };

  // Start connecting: remember a random state in a cookie and send the person to the vendor.
  app.get('/api/sources/:id/connect', (c) => {
    const id = sourceId(c.req.param('id'));
    const connect = oauth(id);
    if (!id || !connect) return c.notFound();
    const missingEnv = sourceStatuses(db, env).find((s) => s.id === id)?.missingEnv ?? [];
    if (missingEnv.length > 0) return c.json({ missingEnv }, 400);
    const state = crypto.randomUUID();
    setCookie(c, STATE_COOKIE, state, { httpOnly: true, sameSite: 'Lax', path: '/api/sources', maxAge: 600 });
    return c.redirect(connect.authorizeUrl(ctx, state), 302);
  });

  // The vendor sends the person back here. A bare request (no code, error or state) answers
  // 200; Hono answers HEAD from this handler, which is what a vendor's address check sends.
  app.get('/api/sources/:id/callback', async (c) => {
    const id = sourceId(c.req.param('id'));
    const connect = oauth(id);
    if (!id || !connect) return c.notFound();
    const params = new URL(c.req.url).searchParams;
    if (!params.has('code') && !params.has('error') && !params.has('state')) return c.text('ok');
    const expected = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: '/api/sources' });
    // Back to Settings, where Connect and the first sync's progress are.
    const failed = (message: string) => c.redirect(`/?connect_error=${encodeURIComponent(message)}#settings`, 302);
    if (!expected || params.get('state') !== expected) {
      return failed('The connection could not be confirmed; click Connect again');
    }
    try {
      await connect.completeConnect(ctx, params);
    } catch (err) {
      return failed(err instanceof Error ? err.message : String(err));
    }
    // Fill the screen without a click; Sync joins this run if pressed meanwhile.
    void syncSource(ctx, id);
    return c.redirect('/#settings', 302);
  });

  // Connect a source that signs in with a password (Tonal). The password is used for this one
  // sign-in, inside the request because it cannot be kept for later, and is never stored,
  // logged or echoed. The sync then runs in the background, as after an OAuth callback.
  app.post('/api/sources/:id/connect', async (c) => {
    const id = sourceId(c.req.param('id'));
    const connect = id && ADAPTERS[id]?.connect;
    if (!id || !connect || connect.kind !== 'credentials') return c.notFound();
    const body = (await c.req.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
    const { username, password } = body ?? {};
    if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
      return c.json({ error: 'Enter your email and password' }, 400);
    }
    try {
      await connect.connectWithCredentials(ctx, { username, password });
    } catch (err) {
      // Adapters build these messages from status fields only, never the credentials.
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
    void syncSource(ctx, id);
    return c.json(sourceStatuses(db, env));
  });

  // Start a sync, or join the one under way, and answer at once. The run continues in the
  // background; its result appears in the statuses (`syncing`, then freshness or `lastError`).
  app.post('/api/sources/:id/sync', (c) => {
    const id = sourceId(c.req.param('id'));
    if (!id || !ADAPTERS[id]) return c.notFound();
    void syncSource(ctx, id);
    return c.json(sourceStatuses(db, env));
  });

  // Forget a source's connection, however it was made; its stored records stay, hidden until it is
  // connected again. A source that is not connected stays so.
  app.post('/api/sources/:id/disconnect', (c) => {
    const id = sourceId(c.req.param('id'));
    if (!id || !ADAPTERS[id]) return c.notFound();
    removeConnection(db, id);
    return c.json(sourceStatuses(db, env));
  });

  app.get('/api/weights', (c) => {
    const asked = Number(c.req.query('limit') ?? MAX_WEIGHTS);
    const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_WEIGHTS) : MAX_WEIGHTS;
    return c.json(resolvedWeights(db, limit));
  });

  app.get('/api/measures', (c) => c.json(latestDaily(db)));

  app.get('/api/kpis', (c) => c.json(kpiTiles(db, connectedIds(), ctx.now())));

  // The Overview's cardio effort chart, over every type (the Cardio page's is part of /api/cardio);
  // JSON null when no connected source reports effort.
  app.get('/api/cardio-effort', (c) => c.json(cardioEffort(db, connectedIds(), ctx.now())));
  // The Cardio page, narrowed to `?type=` (a type's key) when it is one with data; any other value is every type.
  app.get('/api/cardio', (c) => c.json(cardioPage(db, connectedIds(), ctx.now(), c.req.query('type') ?? null)));
  // The Cardio page's body signals; JSON null when no connected source reports any of them.
  app.get('/api/cardio-signals', (c) => c.json(cardioSignals(db, connectedIds(), ctx.now())));
  app.get('/api/activity', (c) => c.json(activity(db, connectedIds(), ctx.now())));
  // The Strength page: every range's figures at once, from stored data only, narrowed to `?region=`
  // (upper, lower or core) when it is one; any other value is every region. The scores never narrow.
  app.get('/api/strength', (c) => c.json(strengthPage(db, connectedIds(), ctx.now(), c.req.query('region') ?? null)));
  // The Body page: weight, body fat, muscle mass and bone mass trends, resolved per day through the ranking.
  app.get('/api/body', (c) => c.json(bodyPage(db, connectedIds(), ctx.now())));
  // Weekly figures: the last 12 weeks of the connected sources' figures, side by side; no page reads them, the assistant's tools will.
  app.get('/api/weekly', (c) => c.json(weekly(db, connectedIds(), ctx.now())));
  // The Overview's muscle load map, from stored records only; JSON null when no connected source has workouts with muscles.
  app.get('/api/muscles', (c) => c.json(muscleMap(db, connectedIds(), ctx.now())));

  // Workout History: the connected sources' newest workouts in a range, optionally of one type or one source.
  app.get('/api/workouts', (c) => {
    const q = parseHistoryQuery({
      type: c.req.query('type'),
      source: c.req.query('source'),
      range: c.req.query('range'),
      pages: c.req.query('pages'),
    });
    if (!q.ok) return c.json({ error: q.error }, 400);
    return c.json(workoutHistory(db, connectedIds(), ctx.now(), q));
  });
  // A workout's sheet, and the person's manual split and merge. The id is a merged workout's
  // `source:vendorId`, URL-encoded. Split and merge exist only from two sources that record workouts.
  app.get('/api/workouts/:id', (c) => {
    const detail = workoutDetail(db, connectedIds(), c.req.param('id'));
    return detail ? c.json(detail) : c.notFound();
  });
  app.post('/api/workouts/:id/split', (c) => {
    const done = splitWorkout(db, connectedIds(), c.req.param('id'));
    return done.ok ? c.json(done) : c.json({ error: done.error }, done.status);
  });
  app.post('/api/workouts/:id/merge', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { with?: unknown } | undefined;
    if (typeof body?.with !== 'string') return c.json({ error: 'Name the workout to merge with' }, 400);
    const done = mergeWorkoutsByHand(db, connectedIds(), c.req.param('id'), body.with);
    return done.ok ? c.json(done) : c.json({ error: done.error }, done.status);
  });

  // Movements: Tonal's movements with their current values and changes, narrowed to `?region=` as
  // /api/strength, and one movement's progression over a range.
  app.get('/api/movements', (c) => c.json(movementList(db, connectedIds(), ctx.now(), c.req.query('region') ?? null)));
  // Effort by movement over its window (effort-zones.ts), narrowed to `?region=` as /api/strength;
  // JSON null when there is nothing to show.
  app.get('/api/effort-by-movement', (c) =>
    c.json(effortByMovement(db, connectedIds(), ctx.now(), c.req.query('region') ?? null)),
  );
  app.get('/api/movements/:id', (c) => {
    const q = parseRange(c.req.query('range'));
    if (!q.ok) return c.json({ error: q.error }, 400);
    const progress = movementProgress(db, connectedIds(), c.req.param('id'), ctx.now(), q.range);
    return progress ? c.json(progress) : c.notFound();
  });

  app.get('/api/measure-sources', (c) => c.json(section()));

  // Rank one measure's sources and answer with the section as it now reads. Stored records are
  // untouched: every figure resolves on read.
  app.put('/api/measure-sources/:measure', async (c) => {
    const body = await c.req.json().catch(() => undefined);
    const parsed = parseOrder(section(), c.req.param('measure'), body);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const { measureSources } = readSettings(db);
    writeSettings(db, { measureSources: { ...measureSources, [parsed.id]: parsed.order } });
    return c.json(section());
  });

  app.post('/api/opened', (c) => {
    try {
      recordEvent(db, EVENT_TYPES.dashboardOpened);
      return c.body(null, 204);
    } catch (err) {
      console.error('failed to record dashboard_opened event', err);
      return c.text('failed to record event', 500);
    }
  });

  app.get('/api/settings', (c) => c.json(readSettings(db)));

  // Settings' Workout types list; which are unticked is the `excludedKinds` setting.
  app.get('/api/workout-kinds', (c) => c.json(workoutKinds(db, connectedIds())));
  // Settings' Muscle names list; the person's choices for them are the `muscleNames` setting.
  app.get('/api/muscle-names', (c) => c.json(muscleNames(db, connectedIds())));
  app.get('/api/workout-types', (c) => c.json(connectedWorkoutTypes(db, connectedIds())));

  // Change one or more settings and answer with all of them as stored, which the screen shows.
  app.put('/api/settings', async (c) => {
    const parsed = parseSettingsPatch(await c.req.json().catch(() => undefined));
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    return c.json(writeSettings(db, parsed.patch));
  });

  app.all('/api/*', (c) => c.notFound());

  const { staticDir } = opts;
  if (staticDir) {
    const getContent = async (path: string) => {
      const file = Bun.file(path);
      return (await file.exists()) ? file : null;
    };
    app.use('*', serveStatic({ root: staticDir, getContent }));
    // Any other GET is a page of the single-page UI.
    app.get('*', serveStatic({ root: staticDir, path: 'index.html', getContent }));
  }

  return app;
}
