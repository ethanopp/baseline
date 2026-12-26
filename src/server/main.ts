import { createApp } from './app';
import { dataDir, openDb } from './db';
import type { SourceContext } from './sources';
import { startScheduler, syncIntervalMs } from './sync';

const port = Number(process.env.PORT ?? 3000);
// The database opens before the server listens, so /health answering means ready.
const ctx: SourceContext = { db: openDb(dataDir()), env: process.env, fetch, now: () => new Date(), sleep: (ms) => Bun.sleep(ms) };
const app = createApp(ctx, { staticDir: 'dist' });
const server = Bun.serve({ port, fetch: app.fetch });
console.log(`baseline listening on ${server.url}`);
startScheduler(ctx, syncIntervalMs(process.env));
