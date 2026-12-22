/**
 * Runs the tests in e2e/server against a local Supabase and a dev server that uses it.
 * Arguments are passed on to Playwright.
 *
 * Only ever talks to this machine: the addresses and keys come from the local Supabase, and take
 * precedence over a `.env` file that may point to a real project.
 */
import { execFileSync, spawn } from 'node:child_process';

const APP_URL = 'http://localhost:5174';
// Services that the tests don't use. Leaving them out makes starting much faster.
const UNUSED_SERVICES = 'studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,postgres-meta,mailpit,supavisor';

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });

run('supabase', ['start', '-x', UNUSED_SERVICES], { stdio: ['ignore', 'ignore', 'inherit'] });
// Applies the migrations from scratch, and removes data of earlier runs.
run('supabase', ['db', 'reset', '--local']);

const status = JSON.parse(run('supabase', ['status', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = status;
if (!['127.0.0.1', 'localhost'].includes(new URL(API_URL).hostname)) {
  throw new Error(`Refusing to run tests against ${API_URL}: it is not on this machine.`);
}

run('npm', ['run', 'generate-schema']);
const env = {
  ...process.env,
  VITE_SUPABASE_URL: API_URL,
  VITE_SUPABASE_ANON_KEY: ANON_KEY,
  VITE_GOOGLE_CLIENT_ID: 'e2e',
  TEST_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
};
const vite = spawn('npx', ['vite', '--port', '5174', '--strictPort'], { env, stdio: ['ignore', 'ignore', 'inherit'], detached: true });

let exitCode = 1;
try {
  for (let attempt = 0; ; attempt++) {
    if (vite.exitCode !== null) throw new Error('The dev server did not start. Is port 5174 in use?');
    if (await fetch(APP_URL).then((response) => response.ok, () => false)) break;
    if (attempt > 60) throw new Error('The dev server did not answer.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const tests = spawn('npx', ['playwright', 'test', '-c', 'playwright.server.config.ts', ...process.argv.slice(2)], { env, stdio: 'inherit' });
  exitCode = await new Promise((resolve) => tests.on('exit', (code) => resolve(code ?? 1)));
} finally {
  if (vite.exitCode === null) process.kill(-vite.pid);
}
process.exit(exitCode);
