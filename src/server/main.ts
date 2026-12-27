import { createApp } from './app';
import { dataDir, openDb } from './db';
import { rebuildFromRaw, type SourceContext } from './sources';
import { startScheduler, syncIntervalMs } from './sync';

const port = Number(process.env.PORT ?? 3000);
// The database opens before the server listens, so /health answering means ready.
const ctx: SourceContext = { db: openDb(dataDir()), env: process.env, fetch, now: () => new Date(), sleep: (ms) => Bun.sleep(ms) };
// Stored records are rebuilt from the raw ones before the server listens, so a normalizer change
// reaches history with no sync and /health still means ready.
rebuildFromRaw(ctx.db);
const app = createApp(ctx, { staticDir: 'dist' });
const server = Bun.serve({ port, fetch: app.fetch });
console.log(`baseline listening on ${server.url}`);
startScheduler(ctx, syncIntervalMs(process.env));
