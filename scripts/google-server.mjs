/**
 * Stands in for Google in the tests of e2e/server: OAuth tokens, the Photos Picker API and the photos.
 * Tests pick photos with `POST /test/pick`, and read what happened with `GET /test/state`.
 */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
const origin = `http://127.0.0.1:${port}`;
/** Small, so that every import has several pages. */
const PAGE_SIZE = 2;
const SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';

/** Access tokens by the refresh token they belong to. */
const grants = new Map();
const sessions = new Map();
const photos = new Map();

const grantOf = (accessToken) => [...grants.values()].find((grant) => grant.accessTokens.has(accessToken));
const issueToken = (grant, expiresIn) => {
  const accessToken = `access-${randomUUID()}`;
  grant.accessTokens.add(accessToken);
  return { access_token: accessToken, expires_in: expiresIn, scope: SCOPE };
};

async function answer(request, url, body) {
  const path = url.pathname;
  if (path === '/token') {
    const form = new URLSearchParams(body.toString());
    if (form.get('grant_type') === 'refresh_token') {
      const grant = grants.get(form.get('refresh_token'));
      if (!grant) return [400, { error: 'invalid_grant' }];
      grant.refreshCount += 1;
      return [200, issueToken(grant, 3600)];
    }
    // The code tells how the test wants the token: `short:<name>` runs out at once.
    const code = form.get('code');
    if (code === 'bad') return [400, { error: 'invalid_grant' }];
    const refreshToken = `refresh-${code}`;
    const grant = { code, redirectUri: form.get('redirect_uri'), accessTokens: new Set(), refreshCount: 0 };
    grants.set(refreshToken, grant);
    return [200, { ...issueToken(grant, code.startsWith('short:') ? 1 : 3600), refresh_token: refreshToken }];
  }
  if (path === '/revoke') {
    const token = new URLSearchParams(body.toString()).get('token');
    return grants.delete(token) ? [200, {}] : [400, { error: 'invalid_token' }];
  }
  if (path === '/test/pick') {
    const { sessionId, items } = JSON.parse(body);
    for (const item of items) photos.set(item.id, { ...item, data: Buffer.from(item.data ?? '', 'base64'), downloads: 0, smallDownloads: 0 });
    Object.assign(sessions.get(sessionId), { mediaItemsSet: true, itemIds: items.map(({ id }) => id) });
    return [200, {}];
  }
  if (path === '/test/state') {
    return [200, {
      grants: [...grants.values()].map(({ code, redirectUri, refreshCount }) => ({ code, redirectUri, refreshCount })),
      sessions: [...sessions.keys()],
      downloads: Object.fromEntries([...photos].map(([id, { downloads }]) => [id, downloads])),
      smallDownloads: Object.fromEntries([...photos].map(([id, { smallDownloads }]) => [id, smallDownloads])),
    }];
  }
  if (path.startsWith('/picker/')) return [200, 'Picker'];
  if (path === '/') return [200, {}];

  if (!grantOf(request.headers.authorization?.replace('Bearer ', ''))) return [401, {}];
  if (path === '/v1/sessions') {
    const id = randomUUID();
    sessions.set(id, { mediaItemsSet: false, itemIds: [] });
    return [200, { id, pickerUri: `${origin}/picker/${id}`, mediaItemsSet: false, pollingConfig: { pollInterval: '0.5s', timeoutIn: '60s' } }];
  }
  if (path.startsWith('/v1/sessions/')) {
    const id = path.split('/').at(-1);
    const session = sessions.get(id);
    if (!session) return [404, {}];
    if (request.method === 'DELETE') return sessions.delete(id) && [200, {}];
    return [200, { id, mediaItemsSet: session.mediaItemsSet }];
  }
  if (path === '/v1/mediaItems') {
    const session = sessions.get(url.searchParams.get('sessionId'));
    if (!session) return [404, {}];
    const start = Number(url.searchParams.get('pageToken') ?? 0);
    const end = start + PAGE_SIZE;
    return [200, {
      mediaItems: session.itemIds.slice(start, end).map((id) => ({
        id, createTime: '2026-07-01T10:00:00Z', mediaFile: { baseUrl: `${origin}/media/${id}`, filename: photos.get(id).filename, mimeType: photos.get(id).mimeType, mediaFileMetadata: photos.get(id).metadata },
      })),
      ...(end < session.itemIds.length && { nextPageToken: String(end) }),
    }];
  }
  if (path.startsWith('/media/') && path.endsWith('=d')) {
    const photo = photos.get(path.slice('/media/'.length, -'=d'.length));
    if (!photo) return [404, {}];
    photo.downloads += 1;
    await new Promise((resolve) => setTimeout(resolve, photo.delayMs ?? 0));
    if (photo.downloads <= (photo.busyCount ?? 0)) return [503, {}];
    return photo.status ? [photo.status, {}] : [200, photo.data];
  }
  // A small version, which browsers get by themselves. Like the original, unless the test says otherwise.
  if (path.startsWith('/media/') && path.endsWith('=w1024-h1024')) {
    const photo = photos.get(path.slice('/media/'.length, -'=w1024-h1024'.length));
    if (!photo) return [404, {}];
    photo.smallDownloads += 1;
    const status = photo.smallStatus ?? photo.status ?? 200;
    return [status, status === 200 ? photo.data : {}, photo.mimeType];
  }
  // A video in both versions, and Google's still of it.
  const [, id, version] = /^\/media\/(.+)=(dv|m18|w\d+-h\d+-no)$/.exec(path) ?? [];
  const video = photos.get(id);
  if (video) {
    if (version.startsWith('w')) return [200, Buffer.from(video.still, 'base64'), 'image/png'];
    if (version === 'm18') return video.small ? [200, Buffer.from(video.small, 'base64'), video.mimeType] : [404, {}];
    video.downloads += 1;
    await new Promise((resolve) => setTimeout(resolve, video.delayMs ?? 0));
    return video.status ? [video.status, {}] : [200, video.data, video.mimeType];
  }
  return [404, {}];
}

createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization');
  if (request.method === 'OPTIONS') {
    response.end();
    return;
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const [status, content, mimeType = 'application/octet-stream'] = await answer(request, new URL(request.url, origin), Buffer.concat(chunks)).catch((error) => {
    console.error('The stand-in for Google failed:', error);
    return [500, {}];
  });
  const isText = typeof content === 'string';
  const isFile = Buffer.isBuffer(content);
  response.writeHead(status, { 'Content-Type': isFile ? mimeType : isText ? 'text/html' : 'application/json' });
  response.end(isFile || isText ? content : JSON.stringify(content));
}).listen(port, '127.0.0.1');
