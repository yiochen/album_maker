/**
 * Serves netlify/functions for the tests in e2e/server, without the Netlify CLI and its sign-in.
 * Like on Netlify, `*-background` functions answer 202 at once and run on.
 */
import { build } from 'esbuild';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const PREFIX = '/.netlify/functions/';
const port = Number(process.argv[2]);

const names = (await readdir(path.join(ROOT, 'netlify/functions')))
  .filter((file) => file.endsWith('.ts')).map((file) => file.slice(0, -3));
// Inside of node_modules, so that the bundles find the packages.
const outdir = await mkdtemp(path.join(ROOT, 'node_modules/.functions-'));
let functions;
try {
  await build({
    entryPoints: names.map((name) => path.join(ROOT, 'netlify/functions', `${name}.ts`)),
    outdir, outExtension: { '.js': '.mjs' }, bundle: true, packages: 'external', platform: 'node', format: 'esm',
  });
  functions = Object.fromEntries(await Promise.all(names.map(async (name) => (
    [name, await import(pathToFileURL(path.join(outdir, `${name}.mjs`)).href)]
  ))));
} finally {
  await rm(outdir, { recursive: true });
}

createServer(async (request, response) => {
  const url = new URL(request.url, `http://localhost:${port}`);
  const name = url.pathname.slice(PREFIX.length);
  // The older functions export `handler` instead, and are not needed here.
  const handle = url.pathname.startsWith(PREFIX) && Object.hasOwn(functions, name) ? functions[name].default : undefined;
  if (typeof handle !== 'function') return void response.writeHead(404).end();

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const answering = handle(new Request(url, {
    method: request.method,
    headers: new Headers(Object.entries(request.headers).map(([key, value]) => [key, String(value)])),
    body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
  })).catch((error) => {
    console.error(`${name} failed:`, error);
    return new Response(null, { status: 500 });
  });
  const answer = name.endsWith('-background') ? new Response(null, { status: 202 }) : await answering;
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(Buffer.from(await answer.arrayBuffer()));
}).listen(port, '127.0.0.1');
