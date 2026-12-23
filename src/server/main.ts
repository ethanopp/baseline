import { createApp } from './app';
import { dataDir, openDb } from './db';

const port = Number(process.env.PORT ?? 3000);
// The database opens before the server listens, so /health answering means ready.
const db = openDb(dataDir());
const app = createApp(db, { staticDir: 'dist' });
const server = Bun.serve({ port, fetch: app.fetch });
console.log(`baseline listening on ${server.url}`);
