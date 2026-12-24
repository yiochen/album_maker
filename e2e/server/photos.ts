/** Test photos, and what the app and the server do with them. */
import { createHash } from 'node:crypto';
import type { Page } from 'playwright/test';
import sharp, { type Sharp } from 'sharp';
import { openImagePool } from '../fixtures';
import { admin, expect, expectStatus, type TestUser } from './fixtures';

type Rgb = [number, number, number];
const QUADRANTS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];

export const idOf = (file: Buffer) => `sha256-${createHash('sha256').update(file).digest('hex')}`;

/** Photo with four differently colored quarters. `accent` makes it a different photo. */
export async function createPhoto(width: number, height: number, accent = 0): Promise<Sharp> {
  const quarters = await Promise.all(QUADRANTS.map(async (background, index) => ({
    input: await sharp({ create: { width: width / 2, height: height / 2, channels: 3, background } }).png().toBuffer(),
    left: (index % 2) * width / 2,
    top: Math.floor(index / 2) * height / 2,
  })));
  const dot = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: accent, g: 9, b: 9 } } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: '#000' } })
    .composite([...quarters, { input: dot, left: 0, top: 0 }]);
}
export const createPng = async (width = 2400, height = 1600, accent = 0) => (await createPhoto(width, height, accent)).png().toBuffer();

export async function pickPhoto(page: Page, name: string, buffer: Buffer, mimeType = 'image/png'): Promise<void> {
  await openImagePool(page);
  await page.getByTestId('source-selector').selectOption('uploaded');
  await page.getByTestId('file-upload-input').setInputFiles({ name, mimeType, buffer });
  await expect(page.locator(`[data-testid="pool-image"] img[alt="${name}"]`)).toBeVisible();
}

export const expectLoaded = (page: Page, selector: string, count: number) => expect.poll(() => (
  page.locator(selector).evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0))
), { timeout: 20_000 }).toEqual(Array(count).fill(true));

/** Colors in the middle of the four quarters of the first photo on the page in the editor. */
export const sampleCanvas = (page: Page): Promise<Rgb[] | null> => page.evaluate(() => {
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

export const isQuadrants = (samples: Rgb[] | null) => !!samples && samples.every(([r, g, b], index) => {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(QUADRANTS[index].slice(start, start + 2), 16));
  return Math.abs(r - red) + Math.abs(g - green) + Math.abs(b - blue) < 40;
});

export interface LocalAsset {
  id: string;
  sizes: string[];
  syncedTo?: string[];
}

/** What this device has stored, without the bytes. */
export const readLocalAssets = (page: Page): Promise<LocalAsset[]> => page.evaluate(async () => {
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

export const getServerAssets = async (user: TestUser) => (
  (await admin.from('assets').select('id, status, mime_type, width, height, bytes').eq('owner_id', user.id).throwOnError()).data!
);

/** The photo is on the server, and the app says so. */
export async function expectUploaded(page: Page, photo: Buffer): Promise<void> {
  await expect.poll(async () => (
    (await readLocalAssets(page)).find(({ id }) => id === idOf(photo))?.syncedTo?.length
  ), { timeout: 30_000 }).toBe(1);
  await expectStatus(page, 'synced');
  await expect(page.getByTestId('photo-upload-status')).toHaveCount(0);
}

export function watchUploads(page: Page): string[] {
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT') uploads.push(request.url());
  });
  return uploads;
}
