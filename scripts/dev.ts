// `bun run dev`: the API on API_PORT (3001) with reload, and Vite in front of it.
export {};
const apiPort = process.env.API_PORT ?? '3001';
const env = { ...process.env, PORT: apiPort, API_PORT: apiPort };

const children = [
  Bun.spawn(['bun', '--watch', 'src/server/main.ts'], { env, stdio: ['inherit', 'inherit', 'inherit'] }),
  Bun.spawn(['bun', 'x', 'vite'], { env, stdio: ['inherit', 'inherit', 'inherit'] }),
];

const stop = () => {
  for (const child of children) child.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// When either exits, stop the other.
const code = await Promise.race(children.map((c) => c.exited));
stop();
process.exit(code);
