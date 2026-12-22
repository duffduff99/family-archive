// Runs the API server (with reload on change) and the Vite dev server together.
// Uses the sample data in .dev-data unless DATA_DIR / LIBRARY_DIR are set.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const env = {
  ...process.env,
  PORT: process.env.PORT ?? '3000',
  HOST: process.env.HOST ?? '127.0.0.1',
  DATA_DIR: process.env.DATA_DIR ?? resolve(root, '.dev-data/data'),
  LIBRARY_DIR: process.env.LIBRARY_DIR ?? resolve(root, '.dev-data/library'),
  WEB_DIR: resolve(root, 'dist/web'),
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
};

if (!existsSync(env.LIBRARY_DIR)) {
  console.log('No sample library yet. Creating one with `npm run sample-data`…');
  await new Promise((done, fail) => spawn('npm', ['run', 'sample-data'], { cwd: root, stdio: 'inherit' }).on('exit', (c) => (c ? fail(new Error('sample-data failed')) : done())));
}

const procs = [
  spawn('npx', ['tsx', 'watch', '--clear-screen=false', 'server/src/main.ts'], { cwd: root, env, stdio: 'inherit' }),
  spawn('npx', ['vite'], { cwd: root, env: process.env, stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => (stop(), process.exit(code ?? 0)));
