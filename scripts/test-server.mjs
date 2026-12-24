/**
 * Runs the tests in e2e/server against a local Supabase, the Netlify Functions, and a dev server that
 * uses them. The storage of the local Supabase stands in for Cloudflare R2: both speak the S3 protocol.
 * Arguments are passed on to Playwright.
 *
 * Only ever talks to this machine: the addresses and keys come from the local Supabase, and take
 * precedence over a `.env` file that may point to a real project.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { AwsClient } from 'aws4fetch';

const APP_URL = 'http://localhost:5174';
const FUNCTIONS_PORT = 5175;
const GOOGLE_PORT = 5176;
const BUCKET = 'album-maker-test';
// Services that the tests don't use. Leaving them out makes starting much faster.
const UNUSED_SERVICES = 'studio,imgproxy,realtime,edge-runtime,logflare,vector,postgres-meta,mailpit,supavisor';

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });

async function waitFor(what, isReady) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await isReady().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} did not answer.`);
}

run('supabase', ['start', '-x', UNUSED_SERVICES], { stdio: ['ignore', 'ignore', 'inherit'] });
// Applies the migrations from scratch, and removes data of earlier runs.
run('supabase', ['db', 'reset', '--local']);

const status = JSON.parse(run('supabase', ['status', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, STORAGE_S3_URL } = status;
for (const url of [API_URL, STORAGE_S3_URL]) {
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error(`Refusing to run tests against ${url}: it is not on this machine.`);
  }
}

run('npm', ['run', 'generate-schema']);
const env = {
  ...process.env,
  VITE_SUPABASE_URL: API_URL,
  VITE_SUPABASE_ANON_KEY: ANON_KEY,
  VITE_GOOGLE_CLIENT_ID: 'e2e',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  TEST_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
  R2_ENDPOINT: STORAGE_S3_URL,
  R2_BUCKET: BUCKET,
  R2_ACCESS_KEY_ID: status.S3_PROTOCOL_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: status.S3_PROTOCOL_ACCESS_KEY_SECRET,
  TEST_FUNCTIONS_URL: `http://127.0.0.1:${FUNCTIONS_PORT}`,
  // Never the real Google, even if a `.env` file has its keys.
  TEST_GOOGLE_URL: `http://127.0.0.1:${GOOGLE_PORT}`,
  GOOGLE_CLIENT_ID: 'e2e',
  GOOGLE_CLIENT_SECRET: 'e2e',
  GOOGLE_TOKEN_KEY: randomBytes(32).toString('base64'),
  TEST_IMPORT_RUN_MS: '4000',
  // Every spread gets a run of its own.
  TEST_EXPORT_RUN_MS: '1',
};

const servers = [];
let exitCode = 1;
try {
  const storage = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });
  await waitFor('The storage', async () => {
    const { ok, status: code } = await storage.fetch(`${STORAGE_S3_URL}/${BUCKET}`, { method: 'PUT' });
    return ok || code === 409;
  });

  const start = (command, args) => {
    const server = spawn(command, args, { env, stdio: ['ignore', 'ignore', 'inherit'], detached: true });
    servers.push(server);
    return server;
  };
  start('node', ['scripts/google-server.mjs', String(GOOGLE_PORT)]);
  start('node', ['scripts/functions-server.mjs', String(FUNCTIONS_PORT)]);
  const vite = start('npx', ['vite', '--port', '5174', '--strictPort']);
  // Any answer means that it is up.
  await waitFor('The stand-in for Google', async () => Boolean(await fetch(env.TEST_GOOGLE_URL)));
  await waitFor('The functions server', async () => Boolean(await fetch(env.TEST_FUNCTIONS_URL)));
  await waitFor('The dev server', async () => {
    if (vite.exitCode !== null) throw new Error('Is port 5174 in use?');
    return (await fetch(APP_URL)).ok;
  });
  const tests = spawn('npx', ['playwright', 'test', '-c', 'playwright.server.config.ts', ...process.argv.slice(2)], { env, stdio: 'inherit' });
  exitCode = await new Promise((resolve) => tests.on('exit', (code) => resolve(code ?? 1)));
} finally {
  for (const server of servers) if (server.exitCode === null) process.kill(-server.pid);
}
process.exit(exitCode);
