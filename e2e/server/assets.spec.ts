import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { devices, type Page } from 'playwright/test';
import sharp, { type Sharp } from 'sharp';
import { getStorage } from '../../netlify/lib/storage';
import { dragFirstPoolImageToCanvas, openImagePool, openNonImagePanel } from '../fixtures';
import {
  addFrame, admin, createAlbum, createUser, expect, expectStatus, focusWindow, listAlbumNames, openAlbum, renewSession, signInOn,
  test, type TestUser,
} from './fixtures';

const FUNCTIONS_URL = 'http://localhost:5174/.netlify/functions';
const phone = devices['Pixel 7'];
type Rgb = [number, number, number];
const QUADRANTS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];

const idOf = (file: Buffer) => `sha256-${createHash('sha256').update(file).digest('hex')}`;

/** Photo with four differently colored quarters. `accent` makes it a different photo. */
async function createPhoto(width: number, height: number, accent = 0): Promise<Sharp> {
  const quarters = await Promise.all(QUADRANTS.map(async (background, index) => ({
    input: await sharp({ create: { width: width / 2, height: height / 2, channels: 3, background } }).png().toBuffer(),
    left: (index % 2) * width / 2,
    top: Math.floor(index / 2) * height / 2,
  })));
  const dot = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: accent, g: 9, b: 9 } } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: '#000' } })
    .composite([...quarters, { input: dot, left: 0, top: 0 }]);
}
const createPng = async (width = 2400, height = 1600, accent = 0) => (await createPhoto(width, height, accent)).png().toBuffer();

async function pickPhoto(page: Page, name: string, buffer: Buffer, mimeType = 'image/png'): Promise<void> {
  await openImagePool(page);
  await page.getByTestId('source-selector').selectOption('uploaded');
  await page.getByTestId('file-upload-input').setInputFiles({ name, mimeType, buffer });
  await expect(page.locator(`[data-testid="pool-image"] img[alt="${name}"]`)).toBeVisible();
}

const expectLoaded = (page: Page, selector: string, count: number) => expect.poll(() => (
  page.locator(selector).evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0))
), { timeout: 20_000 }).toEqual(Array(count).fill(true));

/** Colors in the middle of the four quarters of the first photo on the page in the editor. */
const sampleCanvas = (page: Page): Promise<Rgb[] | null> => page.evaluate(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const canvas = (window as any).__FABRIC_CANVAS__;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const photo = canvas?.getObjects().find((object: any) => object.data?.id && object.data.id !== 'seam');
  if (!photo) return null;
  const { left, top, width, height } = photo.getBoundingRect();
  const zoom = canvas.getZoom() * canvas.getRetinaScaling();
  const context = canvas.lowerCanvasEl.getContext('2d');
  return [0.25, 0.75].flatMap((y) => [0.25, 0.75].map((x) => (
    Array.from(context.getImageData((left + width * x) * zoom, (top + height * y) * zoom, 1, 1).data.slice(0, 3))
  ))) as Rgb[];
});

const isQuadrants = (samples: Rgb[] | null) => !!samples && samples.every(([r, g, b], index) => {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(QUADRANTS[index].slice(start, start + 2), 16));
  return Math.abs(r - red) + Math.abs(g - green) + Math.abs(b - blue) < 40;
});

interface LocalAsset {
  id: string;
  sizes: string[];
  syncedTo?: string[];
}

/** What this device has stored, without the bytes. */
const readLocalAssets = (page: Page): Promise<LocalAsset[]> => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('AlbumEditorDB-v1');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const request = db.transaction('assets').objectStore('assets').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.map((row) => ({
    id: row.id as string,
    sizes: ['original', 'pickedFile', 'preview', 'thumb'].filter((size) => row[size] instanceof Blob),
    syncedTo: row.syncedTo as string[] | undefined,
  }));
});

const getServerAssets = async (user: TestUser) => (
  (await admin.from('assets').select('id, status, mime_type, width, height, bytes').eq('owner_id', user.id).throwOnError()).data!
);

/** The photo is on the server, and the app says so. */
async function expectUploaded(page: Page, photo: Buffer): Promise<void> {
  await expect.poll(async () => (
    (await readLocalAssets(page)).find(({ id }) => id === idOf(photo))?.syncedTo?.length
  ), { timeout: 30_000 }).toBe(1);
  await expectStatus(page, 'synced');
  await expect(page.getByTestId('photo-upload-status')).toHaveCount(0);
}

function watchUploads(page: Page): string[] {
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT') uploads.push(request.url());
  });
  return uploads;
}

const call = (name: string, body: object, token?: string) => fetch(`${FUNCTIONS_URL}/${name}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
});

/** Uploads a photo like the app does, and waits for the smaller versions. */
async function uploadDirectly(user: TestUser, file: Buffer, mimeType: string): Promise<string> {
  const token = user.session.access_token;
  const id = idOf(file);
  const answer = await (await call('asset-upload', { id, mimeType, bytes: file.length }, token)).json();
  expect(answer.status).toBe('needed');
  expect((await fetch(answer.url, { method: 'PUT', body: new Uint8Array(file) })).ok).toBe(true);
  expect((await call('asset-commit', { id, bytes: file.length }, token)).status).toBe(202);
  await expect.poll(async () => (await getServerAssets(user)).find((asset) => asset.id === id)?.status, { timeout: 20_000 }).toBe('ready');
  return id;
}

test('a photo from one device shows on another, and is uploaded only once', async ({ user, openDevice }) => {
  const photo = await createPng();
  const laptop = (await openDevice(user)).page;
  const uploads = watchUploads(laptop);
  await createAlbum(laptop, 'Trip');
  await pickPhoto(laptop, 'beach.png', photo);
  await dragFirstPoolImageToCanvas(laptop);
  await expectUploaded(laptop, photo);
  expect(await getServerAssets(user)).toEqual([
    { id: idOf(photo), status: 'ready', mime_type: 'image/png', width: 2400, height: 1600, bytes: photo.length },
  ]);
  // Computers keep the original.
  expect(await readLocalAssets(laptop)).toEqual([{ id: idOf(photo), sizes: ['original', 'preview', 'thumb'], syncedTo: [user.id] }]);

  // The same photo in another album.
  await createAlbum(laptop, 'Second');
  await pickPhoto(laptop, 'copy.png', photo);
  await expectUploaded(laptop, photo);
  expect(uploads).toHaveLength(1);

  const other = (await openDevice(user)).page;
  const otherUploads = watchUploads(other);
  await expect.poll(() => listAlbumNames(other)).toContain('Trip');
  await openAlbum(other, 'Trip');
  await openImagePool(other);
  await expectLoaded(other, '[data-testid="pool-image"] img', 1);
  await expect.poll(async () => isQuadrants(await sampleCanvas(other)), { timeout: 20_000 }).toBe(true);
  expect(await readLocalAssets(other)).toEqual([]);

  // The same photo picked on the other device.
  await createAlbum(other, 'Third');
  await pickPhoto(other, 'again.png', photo);
  await expectUploaded(other, photo);
  expect(otherUploads).toEqual([]);
});

test('an upload that breaks off continues after a restart, and the other device shows the photo when it arrives', async ({ user, openDevice }) => {
  const photo = await createPng();
  const laptop = (await openDevice(user)).page;
  await laptop.route((url) => url.pathname.includes('/s3/'), (route) => route.abort());
  await createAlbum(laptop, 'Trip');
  await pickPhoto(laptop, 'beach.png', photo);
  await dragFirstPoolImageToCanvas(laptop);
  await expect(laptop.getByTestId('photo-upload-status')).toContainText('Waiting for a connection. 1 photo left', { timeout: 15_000 });
  await expectStatus(laptop, 'waiting');

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Trip');
  await openAlbum(other, 'Trip');
  await openImagePool(other);
  await expect(other.getByTestId('pool-image')).toHaveCount(1);
  await other.waitForTimeout(1000);
  expect(isQuadrants(await sampleCanvas(other))).toBe(false);

  await laptop.reload();
  await openImagePool(laptop);
  await expect(laptop.getByTestId('photo-upload-status')).toHaveAttribute('data-pending', '1');
  await laptop.unrouteAll();
  await focusWindow(laptop);
  await expectUploaded(laptop, photo);

  // Without a reload.
  await focusWindow(other);
  await expectLoaded(other, '[data-testid="pool-image"] img', 1);
  await expect.poll(async () => isQuadrants(await sampleCanvas(other)), { timeout: 20_000 }).toBe(true);
  // Its thumbnail was made while the photo was missing, and must not stay that way.
  await openNonImagePanel(other, 'navigator');
  await expect.poll(() => other.evaluate(async () => {
    const image = document.querySelector<HTMLImageElement>('img[src*="/spread"], img[src*="thumbnail"]');
    if (!image) return 'no thumbnail';
    const bitmap = await createImageBitmap(await (await fetch(image.src)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) return 'photo';
    return 'no photo';
  }), { timeout: 20_000 }).toBe('photo');
});

test('an album is not called synced before its photos are uploaded', async ({ user, openDevice }) => {
  const { page } = await openDevice(user, phone);
  await createAlbum(page, 'Phone');
  await expectStatus(page, 'synced');
  let isServed = false;
  await page.route((url) => url.pathname.includes('/s3/'), async (route) => {
    await expect.poll(() => isServed, { timeout: 30_000 }).toBe(true);
    await route.continue();
  });
  // Every status shown from now on.
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seenStatuses: seen });
    const note = () => seen.push(document.querySelector('.m-header > .sync-status')?.getAttribute('data-status') ?? '');
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-status'] });
  });
  const photo = await createPng(300, 200);
  await page.getByTestId('mobile-file-input').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: photo }]);
  await expect(page.getByTestId('photo-upload-status')).toContainText('Uploading. 1 photo left', { timeout: 15_000 });
  await page.waitForTimeout(2000);
  const statuses = await page.evaluate(() => (window as unknown as { seenStatuses: string[] }).seenStatuses);
  const firstChange = statuses.findIndex((status) => status === 'syncing');
  expect(firstChange).toBeGreaterThanOrEqual(0);
  expect(statuses.slice(firstChange)).not.toContain('synced');
  isServed = true;
  await expectUploaded(page, photo);
});

test('a photo the server refuses is reported, and can be tried again', async ({ user, openDevice }) => {
  test.slow();
  const { page } = await openDevice(user);
  await page.route('**/asset-commit', (route) => route.fulfill({ status: 400, json: { code: 'bad-request', error: 'No' } }));
  await createAlbum(page, 'Trip');
  const photo = await createPng();
  await pickPhoto(page, 'beach.png', photo);
  await expect(page.getByTestId('photo-upload-status')).toContainText('1 photo could not be uploaded', { timeout: 60_000 });
  await expectStatus(page, 'failed');
  await page.unrouteAll();
  await page.getByTestId('photo-upload-retry').click();
  await expectUploaded(page, photo);
});

test('a phone drops uploaded originals, and still shows and crops them and warns about low resolution', async ({ user, openDevice }) => {
  const small = await createPng(600, 400);
  const { page } = await openDevice(user, phone);
  await createAlbum(page, 'Phone');
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.getByTestId('mobile-file-input').setInputFiles([{ name: 'small.png', mimeType: 'image/png', buffer: small }]);
  await expect(page.getByTestId('mobile-photo')).toHaveCount(1);
  await expectUploaded(page, small);
  await expect.poll(() => readLocalAssets(page)).toEqual([{ id: idOf(small), sizes: ['preview', 'thumb'], syncedTo: [user.id] }]);
  await expect(page.getByTestId('mobile-photo')).toContainText('Low res');

  await page.getByTestId('mobile-photo').tap();
  await page.getByTestId('mobile-make-page').tap();
  await page.getByTestId('mobile-suggestion-one-image-full-bleed').tap();
  await page.getByTestId('mobile-element').first().tap();
  await expect(page.getByTestId('mobile-low-res')).toBeVisible();
  await page.getByTestId('mobile-action-crop').tap();
  await expect(page.getByTestId('mobile-crop')).toBeVisible();
  await expectLoaded(page, '[data-testid="mobile-crop-frame"] img', 1);

  // The original comes from the server when something asks for it, and never a smaller one in its place.
  const loadFull = () => page.evaluate(async (id) => {
    const response = await fetch(`/__local__/assets/${id}/full`);
    return { status: response.status, bytes: (await response.arrayBuffer()).byteLength };
  }, idOf(small));
  await page.route('**/asset-urls', (route) => route.abort());
  expect((await loadFull()).status).toBe(503);
  await page.unrouteAll();
  expect(await loadFull()).toEqual({ status: 200, bytes: small.length });
});

test('exports get the originals from the server', async ({ user, openDevice }) => {
  const photo = await createPng();
  const laptop = (await openDevice(user)).page;
  await createAlbum(laptop, 'Trip');
  await pickPhoto(laptop, 'beach.png', photo);
  await dragFirstPoolImageToCanvas(laptop);
  await expectUploaded(laptop, photo);

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Trip');
  await openAlbum(other, 'Trip');
  await openNonImagePanel(other, 'navigator');
  await other.getByTestId('export-album-button').click();
  await other.getByText('Each Spread', { exact: true }).click();
  await other.getByRole('button', { name: 'PNG' }).click();
  await other.getByRole('button', { name: 'Next' }).click();

  // Pages without their photos would be worse than none.
  await other.route('**/asset-urls', (route) => route.abort());
  await other.getByRole('button', { name: 'Generate Export (1)' }).click();
  await expect(other.getByTestId('export-error-banner')).toBeVisible({ timeout: 20_000 });
  await other.unrouteAll();

  const download = other.waitForEvent('download');
  await other.getByRole('button', { name: 'Generate Export (1)' }).click();
  const [png] = Object.values((await JSZip.loadAsync(await readFile(await (await download).path()))).files);
  const { data, info } = await sharp(await png.async('nodebuffer')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const colors = new Set<string>();
  for (let i = 0; i < data.length; i += info.channels * 97) colors.add([data[i], data[i + 1], data[i + 2]].join());
  for (const color of ['255,0,0', '0,255,0', '0,0,255', '255,255,0']) expect(colors, color).toContain(color);

  await other.goto('/');
  await expect(other.getByTestId('album-name-input')).toHaveValue('Trip');
  await other.getByRole('button', { name: 'Open album list' }).click();
  const archiveDownload = other.waitForEvent('download');
  await other.getByTestId('export-album-file-button').click();
  const archive = await JSZip.loadAsync(await readFile(await (await archiveDownload).path()));
  expect((await archive.file(`assets/${idOf(photo)}/original`)!.async('nodebuffer')).equals(photo)).toBe(true);
  expect(JSON.parse(await archive.file('manifest.json')!.async('string')).assets[idOf(photo)]).toMatchObject({ width: 2400, height: 1600 });
});

test('a HEIC photo is uploaded as it was picked, and shown as a JPEG', async ({ user, openDevice }) => {
  const heic = await readFile(path.join(import.meta.dirname, '../data/rotated.heic'));
  const { page } = await openDevice(user);
  await createAlbum(page, 'Trip');
  await pickPhoto(page, 'IMG_1.heic', heic, 'image/heic');
  await expectUploaded(page, heic);
  expect(await getServerAssets(user)).toEqual([
    { id: idOf(heic), status: 'ready', mime_type: 'image/heic', width: 1200, height: 1600, bytes: heic.length },
  ]);
  expect((await getStorage().read(user.id, idOf(heic), 'original')).equals(heic)).toBe(true);
  // It was only kept for the upload.
  expect(await readLocalAssets(page)).toMatchObject([{ sizes: ['original', 'preview', 'thumb'] }]);

  const [{ width, height }] = await page.evaluate(async (id) => {
    const bitmap = await createImageBitmap(await (await fetch(`/__local__/assets/${id}/preview`)).blob());
    return [{ width: bitmap.width, height: bitmap.height }];
  }, idOf(heic));
  const { data, info } = await sharp(await getStorage().read(user.id, idOf(heic), 'preview')).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([width, height]);
  expect([...data.subarray(0, 3)].map((value) => Math.round(value / 255))).toEqual([0, 0, 1]);

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Trip');
  const type = await other.evaluate(async (id) => (await fetch(`/__local__/assets/${id}/full`)).headers.get('Content-Type'), idOf(heic));
  expect(type).toBe('image/jpeg');
});

for (const { name, mimeType, make } of [
  { name: 'a rotated JPEG', mimeType: 'image/jpeg', make: async () => (await createPhoto(1600, 1200)).withMetadata({ orientation: 6 }).jpeg().toBuffer() },
  { name: 'a mirrored JPEG', mimeType: 'image/jpeg', make: async () => (await createPhoto(1501 * 2, 1000)).withMetadata({ orientation: 2 }).jpeg().toBuffer() },
  { name: 'a WebP', mimeType: 'image/webp', make: async () => (await createPhoto(1300, 1900)).webp().toBuffer() },
  { name: 'a small PNG', mimeType: 'image/png', make: () => createPng(300, 200) },
]) {
  test(`the server makes the same smaller versions as the app of ${name}`, async ({ user, openDevice }) => {
    const file = await make();
    const { page } = await openDevice(null);
    await pickPhoto(page, 'photo', file, mimeType);
    const local = await page.evaluate(async (id) => {
      const blob = await (await fetch(`/__local__/assets/${id}/preview`)).blob();
      const bitmap = await createImageBitmap(blob);
      return { type: blob.type, width: bitmap.width, height: bitmap.height, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
    }, idOf(file));

    const id = await uploadDirectly(user, file, mimeType);
    const [, preview] = await Promise.all((['thumb', 'preview'] as const).map(async (variant) => {
      const response = await fetch(await getStorage().signDownload(user.id, id, variant, 60));
      expect(response.headers.get('Content-Type')).toBe(local.type);
      return Buffer.from(await response.arrayBuffer());
    }));
    // Both are upright now, so nothing may turn them again.
    const sample = async (image: Buffer) => {
      const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      return [info.width, info.height, ...[0.25, 0.75].flatMap((y) => [0.25, 0.75].map((x) => {
        const start = (Math.floor(info.height * y) * info.width + Math.floor(info.width * x)) * 3;
        return [...data.subarray(start, start + 3)].map((value) => Math.round(value / 255)).join();
      }))];
    };
    expect(await sample(preview)).toEqual(await sample(Buffer.from(local.bytes)));
    expect((await sharp(preview).metadata()).orientation ?? 1).toBe(1);
  });
}

test('photos are private to their owner', async ({ user }) => {
  const id = await uploadDirectly(user, await createPng(300, 200), 'image/png');
  const other = await createUser();
  const stranger = await createUser({ isAllowed: false });
  const items = [{ id, size: 'thumb' }, { id, size: 'full' }, { id: `sha256-${'0'.repeat(64)}`, size: 'thumb' }];

  const own = await (await call('asset-urls', { items }, user.session.access_token)).json();
  expect(own.urls).toEqual([expect.any(String), expect.any(String), null]);
  expect((await fetch(own.urls[0])).status).toBe(200);
  // The URL is good for this one object only.
  expect((await fetch(own.urls[0].replace('/thumb?', '/original?'))).ok).toBe(false);
  expect((await fetch(own.urls[0].replace(user.id, other.id))).ok).toBe(false);
  expect((await fetch(own.urls[0].split('?')[0])).ok).toBe(false);
  expect((await fetch(own.urls[0], { method: 'DELETE' })).ok).toBe(false);

  expect((await (await call('asset-urls', { items }, other.session.access_token)).json()).urls).toEqual([null, null, null]);
  for (const name of ['asset-upload', 'asset-commit', 'asset-urls']) {
    expect((await call(name, {}, stranger.session.access_token)).status, name).toBe(403);
    expect((await call(name, {})).status, name).toBe(401);
  }
});

test('the server checks what it is sent', async ({ user }) => {
  const token = user.session.access_token;
  const file = await createPng(300, 200);
  const id = idOf(file);
  const upload = { id, mimeType: 'image/png', bytes: file.length };
  for (const wrong of [{ id: '../other' }, { mimeType: 'text/html' }, { bytes: 0 }, { bytes: 1e12 }]) {
    expect((await call('asset-upload', { ...upload, ...wrong }, token)).status, JSON.stringify(wrong)).toBe(400);
  }
  for (const items of [undefined, [{ id: '../x', size: 'thumb' }], [{ id, size: 'original/../../x' }], Array(51).fill({ id, size: 'thumb' })]) {
    expect((await call('asset-urls', { items }, token)).status).toBe(400);
  }

  const { url } = await (await call('asset-upload', upload, token)).json();
  expect((await call('asset-commit', { id, bytes: file.length }, token)).status).toBe(409);

  // Other content of the same size is found out, and removed.
  await fetch(url, { method: 'PUT', body: new Uint8Array(file.length) });
  expect((await call('asset-commit', { id, bytes: file.length }, token)).status).toBe(202);
  await expect.poll(() => getStorage().getSize(user.id, id, 'original')).toBe(null);
  expect(await getServerAssets(user)).toMatchObject([{ status: 'pending' }]);
  expect(await (await call('asset-upload', upload, token)).json()).toMatchObject({ status: 'needed' });

  // An original that arrived without its commit is not sent again.
  await fetch(url, { method: 'PUT', body: new Uint8Array(file) });
  expect(await (await call('asset-upload', upload, token)).json()).toEqual({ status: 'uploaded' });
});

test('clearing the device removes synced photos, and they come back', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  const mine = await createPng(300, 200, 1);
  await createAlbum(page, 'Mine');
  await pickPhoto(page, 'mine.png', mine);
  await signInOn(page, user);
  await createAlbum(page, 'Synced');
  const synced = await createPng(300, 200, 2);
  await pickPhoto(page, 'synced.png', synced);
  await expectUploaded(page, synced);

  page.on('dialog', (dialog) => dialog.accept());
  await page.getByTestId('settings-button').click();
  await page.getByTestId('sign-out-and-clear').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await readLocalAssets(page)).map(({ id }) => id)).toEqual([idOf(mine)]);

  await signInOn(page, { ...user, session: await renewSession(user) });
  await expect.poll(() => listAlbumNames(page)).toContain('Synced');
  await openAlbum(page, 'Synced');
  await openImagePool(page);
  await expectLoaded(page, '[data-testid="pool-image"] img', 1);
});

test('clearing the device keeps albums whose photos are not uploaded', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await page.route((url) => url.pathname.includes('/s3/'), (route) => route.abort());
  await createAlbum(page, 'Unsent');
  const photo = await createPng(300, 200);
  await pickPhoto(page, 'photo.png', photo);
  await expect(page.getByTestId('photo-upload-status')).toContainText('Waiting', { timeout: 15_000 });
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByTestId('settings-button').click();
  await page.getByTestId('sign-out-and-clear').click();
  await expect(page.getByTestId('account-message')).toContainText('1 album was kept');
  await page.keyboard.press('Escape');
  expect(await listAlbumNames(page)).toContain('Unsent');
  expect(await readLocalAssets(page)).toMatchObject([{ id: idOf(photo), sizes: ['original', 'preview', 'thumb'] }]);
});

test('without an image storage on the server, albums sync and photos stay on the device', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await page.route('**/.netlify/functions/account', (route) => route.fulfill({
    json: { email: user.email, isStorageConfigured: false },
  }));
  await signInOn(page, user);
  await createAlbum(page, randomUUID());
  await pickPhoto(page, 'photo.png', await createPng(300, 200));
  await addFrame(page);
  await expectStatus(page, 'synced');
  await expect(page.getByTestId('photo-upload-status')).toHaveCount(0);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('account-panel')).toContainText('Photos are not');
  expect(await getServerAssets(user)).toEqual([]);
  expect(await readLocalAssets(page)).toMatchObject([{ sizes: ['original', 'preview', 'thumb'] }]);
});
