import type { Database } from 'bun:sqlite';
import { Hono } from 'hono';
import { serveStatic } from 'hono/serve-static';
import { EVENT_TYPES, recordEvent } from './db';
import { sourceStatuses } from './sources';

export function createApp(db: Database, opts: { staticDir?: string } = {}): Hono {
  const app = new Hono();

  app.get('/health', (c) => c.text('ok'));

  app.get('/api/sources', (c) => c.json(sourceStatuses(db)));

  app.post('/api/opened', (c) => {
    try {
      recordEvent(db, EVENT_TYPES.dashboardOpened);
      return c.body(null, 204);
    } catch (err) {
      console.error('failed to record dashboard_opened event', err);
      return c.text('failed to record event', 500);
    }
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
