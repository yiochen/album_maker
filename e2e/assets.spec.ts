import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import type { Page } from 'playwright/test';
import { test, expect, openImagePool, openNonImagePanel, dragFirstPoolImageToCanvas } from './fixtures';

type Json = Record<string, unknown>;
type Rgb = [number, number, number];

const DB_NAME = 'AlbumEditorDB-v1';
const STORED_ASSET_ID = /^sha256-[0-9a-f]{64}$/;
const URL_FIELD = /"(fullUrl|previewUrl|thumbnailUrl)"|__local__/;
// Mirrored and rotated, cropped off-center: any lost field changes which quadrant colors are visible.
const CROP = { zoom: 1.4, panX: 0.2, panY: 0.7, orientation: [0, 1, 1, 0] };

/** PNG with four differently colored quadrants, so crop and orientation are visible in samples. */
async function createPhoto(page: Page, width: number, height: number, accent = '#0000ff'): Promise<Buffer> {
  const bytes = await page.evaluate(async ({ width, height, accent }) => {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    [['#ff0000', 0, 0], ['#00ff00', 1, 0], [accent, 0, 1], ['#ffff00', 1, 1]].forEach(([color, x, y]) => {
      ctx.fillStyle = color as string;
      ctx.fillRect(Number(x) * width / 2, Number(y) * height / 2, width / 2, height / 2);
    });
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, { width, height, accent });
  return Buffer.from(bytes);
}

/** PNG whose red and green channels encode x and y, so any shift, stretch or turn changes the samples. */
async function createGradientPhoto(page: Page): Promise<number[]> {
  await page.goto('/favicon.svg');
  return page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1200, 800);
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(1200, 800);
    for (let i = 0; i < 1200 * 800; i += 1) {
      image.data.set([(i % 1200) * 255 / 1200, Math.floor(i / 1200) * 255 / 800, 0, 255], i * 4);
    }
    ctx.putImageData(image, 0, 0);
    return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  });
}

async function uploadPhoto(page: Page, name: string, buffer: Buffer): Promise<void> {
  await openImagePool(page);
  await page.getByTestId('source-selector').selectOption('uploaded');
  await page.getByTestId('file-upload-input').setInputFiles({ name, mimeType: 'image/png', buffer });
  await expect(page.locator(`[data-testid="pool-image"] img[alt="${name}"]`)).toBeVisible();
  await expect(page.getByTestId('import-button')).toBeEnabled();
}

async function readStore<T = Json>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(async ({ name, store }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      // Blobs don't survive the trip to the test, so report their size.
      return rows.map((row) => Object.fromEntries(Object.entries(row as object).map(
        ([key, value]) => [key, value instanceof Blob ? value.size : value],
      )));
    } finally {
      db.close();
    }
  }, { name: DB_NAME, store }) as Promise<T[]>;
}

const readAlbumData = async (page: Page): Promise<Record<string, string>> => Object.fromEntries(
  (await readStore<{ id: string; data: string }>(page, 'albums')).map(({ id, data }) => [id, data]),
);

/** Create the database exactly as the release before Asset IDs did (Dexie version 1 is IndexedDB version 10). */
async function seedOldDatabase(
  page: Page,
  uploads: Array<{ id: string; bytes?: number[]; previewBytes?: number[]; filename: string }>,
  albums: Array<Json & { id: string; name: string }>,
): Promise<void> {
  await page.goto('/favicon.svg');
  await page.evaluate(async ({ name, uploads, albums }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 10);
      request.onupgradeneeded = () => {
        const albumStore = request.result.createObjectStore('albums', { keyPath: 'id' });
        albumStore.createIndex('name', 'name');
        albumStore.createIndex('lastModified', 'lastModified');
        request.result.createObjectStore('settings', { keyPath: 'key' });
        request.result.createObjectStore('uploadedImages', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['albums', 'settings', 'uploadedImages'], 'readwrite');
    const toBlob = (bytes?: number[]) => bytes && new Blob([new Uint8Array(bytes)], { type: 'image/png' });
    uploads.forEach(({ id, bytes, previewBytes, filename }) => tx.objectStore('uploadedImages').put({
      id,
      sourceImageId: filename,
      ...(bytes ? { blob: toBlob(bytes) } : {}),
      previewBlob: toBlob(previewBytes ?? bytes),
      thumbnailBlob: toBlob(previewBytes ?? bytes),
      filename,
      mimeType: 'image/png',
      width: 1200,
      height: 800,
      createdAt: 1000,
    }));
    albums.forEach((album, index) => tx.objectStore('albums').put({
      id: album.id, name: album.name, lastModified: 5000 - index, data: JSON.stringify(album),
    }));
    tx.objectStore('settings').put({ key: 'currentAlbumId', value: albums[0].id });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { name: DB_NAME, uploads, albums });
}

const oldUrls = (uploadId: string) => ({
  fullUrl: `/__local__/uploaded/full/${uploadId}`,
  previewUrl: `/__local__/uploaded/preview/${uploadId}`,
  thumbnailUrl: `/__local__/uploaded/thumb/${uploadId}`,
});

const oldElement = (id: string, box: number[], content: Json) => ({
  id,
  type: 'image',
  rotation: 0,
  box: { x1: box[0], y1: box[1], x2: box[2], y2: box[3] },
  content: { originalWidth: 1200, originalHeight: 800, lockAspectRatio: true, isPlaceholder: false, ...content },
});

const oldAlbum = (id: string, elements: Json[], imagePool: Json[] = []) => ({
  id,
  name: id,
  settings: { pageWidth: 8, pageHeight: 10, unit: 'inch', isSquare: false, maxPages: 40 },
  createdAt: 1,
  updatedAt: 1,
  spreads: [{ id: `${id}-spread`, versionId: 'old-version', elements, background: '#ffffff' }],
  imagePool,
});

const openApp = async (page: Page): Promise<void> => {
  await page.goto('/');
  await expect(page.getByTestId('album-editor')).toBeVisible();
};

/**
 * Colors at a grid of points inside every image on the canvas, in element order. Null until it has loaded.
 * The points avoid the low-res badge, the pan control and the page seam.
 */
async function sampleCanvasImages(page: Page): Promise<Array<Rgb[] | null>> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const canvas = (window as any).__FABRIC_CANVAS__;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const images = (canvas?.getObjects() ?? []).filter((object: any) => object.pageElement?.type === 'image');
    const ctx = (canvas?.lowerCanvasEl as HTMLCanvasElement)?.getContext('2d');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return images.map((object: any) => {
      if (!object.innerImage.getElement()?.naturalWidth) return null;
      const { x1, y1, x2, y2 } = object.pageElement.box;
      return [0.35, 0.6, 0.85].flatMap((fy) => [0.3, 0.7].map((fx) => Array.from(ctx!.getImageData(
        Math.round((x1 + (x2 - x1) * fx) * canvas.width),
        Math.round((y1 + (y2 - y1) * fy) * canvas.height),
        1,
        1,
      ).data.slice(0, 3))));
    });
  });
}

/** The same grid of points as `sampleCanvasImages`, read from an exported spread PNG. */
async function sampleExport(page: Page, png: Buffer, box: Record<'x1' | 'y1' | 'x2' | 'y2', number>): Promise<Rgb[]> {
  return page.evaluate(async ({ bytes, box }) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return [0.35, 0.6, 0.85].flatMap((fy) => [0.3, 0.7].map((fx) => Array.from(ctx.getImageData(
      Math.round((box.x1 + (box.x2 - box.x1) * fx) * canvas.width),
      Math.round((box.y1 + (box.y2 - box.y1) * fy) * canvas.height),
      1,
      1,
    ).data.slice(0, 3)) as Rgb));
  }, { bytes: Array.from(png), box });
}

/** Export the album's only spread through the export page. */
async function exportSpreadPng(page: Page): Promise<Buffer> {
  await openNonImagePanel(page, 'navigator');
  await page.getByTestId('export-album-button').click();
  await page.getByText('Each Spread', { exact: true }).click();
  await page.getByRole('button', { name: 'PNG' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate Export (1)' }).click();
  const zip = await JSZip.loadAsync(await readFile(await (await downloadPromise).path()));
  const [png] = Object.values(zip.files);
  return png.async('nodebuffer');
}

function expectSameColors(actual: Rgb[], expected: Rgb[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((color, point) => color.forEach((channel, index) => {
    expect(Math.abs(channel - expected[point][index]), `point ${point}: ${color} vs ${expected[point]}`).toBeLessThan(12);
  }));
}

async function waitForCanvasImages(page: Page, count: number): Promise<Rgb[][]> {
  await expect.poll(async () => {
    const samples = await sampleCanvasImages(page);
    return samples.length === count && samples.every((sample) => sample?.some(([r, g, b]) => r + g + b < 700));
  }).toBe(true);
  return await sampleCanvasImages(page) as Rgb[][];
}

async function expectPoolImagesLoaded(page: Page, count: number): Promise<void> {
  await openImagePool(page);
  const images = page.locator('[data-testid="pool-image"] img');
  await expect(images).toHaveCount(count);
  await expect.poll(() => images.evaluateAll(
    (nodes) => nodes.every((node) => (node as HTMLImageElement).naturalWidth > 0),
  )).toBe(true);
}

async function downloadAlbumFile(page: Page): Promise<Buffer> {
  await page.getByRole('button', { name: 'Open album list' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-album-file-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  return readFile(await download.path());
}

async function importAlbumFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Open album list' });
  if (await toggle.count() > 0) await toggle.click();
  await page.getByTestId('import-album-file-input').setInputFiles({
    name, mimeType: name.endsWith('.zip') ? 'application/zip' : 'application/json', buffer,
  });
}

/** Crop the first element and return its colors once the canvas shows the change. */
async function cropFirstElement(page: Page, crop: typeof CROP): Promise<Rgb[]> {
  const before = JSON.stringify(await sampleCanvasImages(page));
  await page.evaluate(async (contentTransform) => {
    const path = '/src/states/albumStore.ts';
    const { useAlbumStore } = await import(/* @vite-ignore */ path);
    const { album, updateElement } = useAlbumStore.getState();
    const spread = album.spreads[0];
    updateElement(spread.id, spread.elements[0].id, { content: { contentTransform } });
  }, crop);
  await expect.poll(async () => JSON.stringify(await sampleCanvasImages(page))).not.toBe(before);
  return (await waitForCanvasImages(page, 1))[0];
}

const isLowResBadgeVisible = (page: Page): Promise<boolean> => page.evaluate(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const object = (window as any).__FABRIC_CANVAS__.getObjects().find((item: any) => item.pageElement?.type === 'image');
  return object.lowResBadgeBg.visible;
});

test.describe('Assets', () => {
  test('an uploaded photo still shows on the spread after a reload', async ({ appPage }) => {
    await uploadPhoto(appPage, 'photo.png', await createPhoto(appPage, 1200, 800));
    await dragFirstPoolImageToCanvas(appPage);
    const [before] = await waitForCanvasImages(appPage, 1);
    await expect.poll(async () => Object.values(await readAlbumData(appPage)).join()).toContain('"elements":[{');

    await appPage.reload();
    const [after] = await waitForCanvasImages(appPage, 1);
    expectSameColors(after, before);
    await expectPoolImagesLoaded(appPage, 1);

    const saved = Object.values(await readAlbumData(appPage)).join();
    expect(saved).not.toMatch(URL_FIELD);
    expect(saved).toMatch(/"assetId":"sha256-[0-9a-f]{64}"/);
  });

  test('uploading the same bytes twice stores one asset', async ({ appPage }) => {
    const photo = await createPhoto(appPage, 600, 400);
    await uploadPhoto(appPage, 'photo.png', photo);
    await uploadPhoto(appPage, 'photo.png', photo);
    await uploadPhoto(appPage, 'renamed.png', photo);
    expect(await readStore(appPage, 'assets')).toHaveLength(1);
    await expectPoolImagesLoaded(appPage, 2);

    await uploadPhoto(appPage, 'other.png', await createPhoto(appPage, 600, 400, '#ff00ff'));
    expect(await readStore(appPage, 'assets')).toHaveLength(2);
  });

  test('migrates an old URL-based database once and keeps every image', async ({ page }) => {
    await page.goto('/favicon.svg');
    const photo = Array.from(await createPhoto(page, 1200, 800));
    const other = Array.from(await createPhoto(page, 1200, 800, '#ff00ff'));
    const crop = { contentTransform: CROP };
    await seedOldDatabase(page, [
      { id: 'upload-a', bytes: photo, filename: 'a.png' },
      { id: 'upload-a-again', bytes: photo, filename: 'a-again.png' },
      { id: 'google-b', bytes: other, filename: 'b.png' },
      { id: 'interrupted', previewBytes: photo.concat(0), filename: 'interrupted.png' },
      { id: 'unused', bytes: other.concat(0), filename: 'unused.png' },
    ], [
      oldAlbum('current', [
        oldElement('one', [0.05, 0.1, 0.25, 0.4], { ...oldUrls('upload-a'), sourceId: 'uploaded', sourceImageId: 'a.png', ...crop }),
        oldElement('two', [0.3, 0.1, 0.45, 0.4], { ...oldUrls('google-b'), sourceId: 'google-photos', sourceImageId: 'b' }),
        oldElement('three', [0.55, 0.1, 0.75, 0.4], {
          fullUrl: '/__local__/dummyColors/full/EF4444/4032x3024',
          previewUrl: '/__local__/dummyColors/preview/EF4444/1024x768',
          thumbnailUrl: '/__local__/dummyColors/thumb/EF4444/400x300',
          sourceId: 'dummy-colors',
          sourceImageId: 'dummy-0-0',
        }),
        oldElement('four', [0.8, 0.1, 0.95, 0.4], { ...oldUrls('interrupted'), sourceId: 'google-photos', sourceImageId: 'i' }),
        oldElement('empty', [0.55, 0.5, 0.75, 0.8], {
          fullUrl: '', previewUrl: '', thumbnailUrl: '', sourceId: 'placeholder', sourceImageId: 'p', isPlaceholder: true,
        }),
      ], [{
        id: 'pool-b', ...oldUrls('google-b'), sourceId: 'google-photos', sourceImageId: 'b', filename: 'b.png',
        mimeType: 'image/png', width: 1200, height: 800, importStage: 'done', importProgress: 100,
      }]),
      oldAlbum('second', [
        oldElement('five', [0.1, 0.1, 0.4, 0.4], { ...oldUrls('upload-a-again'), sourceId: 'uploaded', sourceImageId: 'a-again.png' }),
        oldElement('gone', [0.6, 0.1, 0.9, 0.4], { ...oldUrls('never-stored'), sourceId: 'uploaded', sourceImageId: 'gone.png' }),
      ]),
    ]);

    await openApp(page);
    // The placeholder is on the canvas too, but has no image to wait for.
    await expect.poll(async () => (await sampleCanvasImages(page)).filter(Boolean).length).toBe(4);
    await expectPoolImagesLoaded(page, 1);

    const albums = await readAlbumData(page);
    expect(Object.values(albums).join()).not.toMatch(URL_FIELD);
    const current = JSON.parse(albums.current);
    const second = JSON.parse(albums.second);
    const contents = current.spreads[0].elements.map((element: { content: Json }) => element.content);
    expect(contents[0]).toMatchObject({ assetId: expect.stringMatching(STORED_ASSET_ID), originalWidth: 1200, ...crop });
    expect(contents[1].assetId).toBe(current.imagePool[0].assetId);
    expect(contents[2].assetId).toBe('dummy-EF4444-4032x3024');
    expect(contents[4].assetId).toBeNull();
    // Both uploads of the same photo now point at one asset.
    expect(second.spreads[0].elements[0].content.assetId).toBe(contents[0].assetId);
    // Bytes that were never here stay identifiable instead of being dropped.
    expect(second.spreads[0].elements[1].content.assetId).toBe('legacy-never-stored');

    const assets = await readStore(page, 'assets');
    expect(assets).toHaveLength(4);
    expect(assets.find(({ id }) => id === contents[1].assetId)).toMatchObject({ sourceId: 'google-photos', original: other.length });
    expect(await readStore(page, 'uploadedImages')).toHaveLength(0);

    await page.reload();
    await expect(page.getByTestId('album-editor')).toBeVisible();
    await expect.poll(async () => (await sampleCanvasImages(page)).filter(Boolean).length).toBe(4);
    expect(await readAlbumData(page)).toEqual(albums);
    expect(await readStore(page, 'assets')).toEqual(assets);
  });

  test('keeps an upload it cannot read, and still opens the album', async ({ page }) => {
    await page.goto('/favicon.svg');
    const photo = Array.from(await createPhoto(page, 1200, 800));
    await seedOldDatabase(page, [{ id: 'upload-a', bytes: photo, filename: 'a.png' }], [
      oldAlbum('current', [
        oldElement('one', [0.1, 0.1, 0.4, 0.4], { ...oldUrls('upload-a'), sourceId: 'uploaded', sourceImageId: 'a.png' }),
      ]),
    ]);
    await page.addInitScript(() => {
      if (sessionStorage.getItem('hashing-works')) return;
      crypto.subtle.digest = () => Promise.reject(new Error('hashing unavailable'));
    });

    await openApp(page);
    await waitForCanvasImages(page, 1);
    expect(await readStore(page, 'uploadedImages')).toHaveLength(1);
    expect((await readAlbumData(page)).current).toContain('"assetId":"legacy-upload-a"');

    // The next start picks up where this one stopped.
    await page.evaluate(() => sessionStorage.setItem('hashing-works', '1'));
    await openApp(page);
    await waitForCanvasImages(page, 1);
    expect(await readStore(page, 'uploadedImages')).toHaveLength(0);
    expect((await readAlbumData(page)).current).toMatch(/"assetId":"sha256-/);
  });

  test('restores an exported album in a fresh browser with crop and orientation', async ({ appPage, browser, baseURL }) => {
    await uploadPhoto(appPage, 'photo.png', await createPhoto(appPage, 1200, 800));
    await dragFirstPoolImageToCanvas(appPage);
    await waitForCanvasImages(appPage, 1);
    const original = await cropFirstElement(appPage, CROP);

    const archive = await downloadAlbumFile(appPage);
    const [asset] = await readStore<{ id: string }>(appPage, 'assets');
    const zip = await JSZip.loadAsync(archive);
    expect(Object.values(zip.files).filter((file) => !file.dir).map((file) => file.name).sort()).toEqual([
      'album.json', `assets/${asset.id}/original`, `assets/${asset.id}/preview`, `assets/${asset.id}/thumb`, 'manifest.json',
    ]);

    const context = await browser.newContext({ baseURL });
    try {
      const freshPage = await context.newPage();
      await openApp(freshPage);
      await importAlbumFile(freshPage, 'album.zip', archive);
      const [restored] = await waitForCanvasImages(freshPage, 1);
      expectSameColors(restored, original);
      await expect(freshPage.getByTestId('album-transfer-message')).toHaveCount(0);
      expect(await readStore(freshPage, 'assets')).toEqual(await readStore(appPage, 'assets'));
      const saved = Object.values(await readAlbumData(freshPage)).find((data) => data.includes(asset.id));
      expect(JSON.parse(saved!).spreads[0].elements[0].content.contentTransform).toEqual(CROP);

      // Importing again adds an album but no second copy of the photo.
      const albumCount = (await readStore(freshPage, 'albums')).length;
      await importAlbumFile(freshPage, 'album.zip', archive);
      await expect.poll(async () => (await readStore(freshPage, 'albums')).length).toBe(albumCount + 1);
      expect(await readStore(freshPage, 'assets')).toHaveLength(1);

      await freshPage.reload();
      const [reloaded] = await waitForCanvasImages(freshPage, 1);
      expectSameColors(reloaded, original);
    } finally {
      await context.close();
    }
  });

  test('imports an old JSON-only export when its images are on this device', async ({ page }) => {
    await page.goto('/favicon.svg');
    const photo = Array.from(await createPhoto(page, 1200, 800));
    const album = oldAlbum('current', [
      oldElement('one', [0.1, 0.1, 0.4, 0.4], { ...oldUrls('upload-a'), sourceId: 'uploaded', sourceImageId: 'a.png' }),
    ]);
    await seedOldDatabase(page, [{ id: 'upload-a', bytes: photo, filename: 'a.png' }], [oldAlbum('blank', [])]);
    await openApp(page);

    await importAlbumFile(page, 'old-export.json', Buffer.from(JSON.stringify(album, null, 2)));
    await waitForCanvasImages(page, 1);
    await expect(page.getByTestId('album-transfer-message')).toHaveCount(0);

    // The same file with an image this device never had says so.
    const foreign = JSON.stringify(album).replaceAll('upload-a', 'elsewhere');
    await importAlbumFile(page, 'old-export.json', Buffer.from(foreign));
    await expect(page.getByTestId('album-transfer-message')).toContainText('1 photo could not be found');
  });

  test('rejects an invalid album file without changing anything', async ({ appPage }) => {
    const before = await readAlbumData(appPage);
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'photo-album-archive', version: 1, assets: {} }));
    zip.file('album.json', JSON.stringify({ id: 'x', name: 'No spreads' }));
    await importAlbumFile(appPage, 'broken.zip', await zip.generateAsync({ type: 'nodebuffer' }));
    await expect(appPage.getByTestId('album-transfer-message')).toContainText('Import failed');
    expect(await readAlbumData(appPage)).toEqual(before);
  });

  test('shows the low-res badge only for a photo below print resolution', async ({ appPage }) => {
    await uploadPhoto(appPage, 'small.png', await createPhoto(appPage, 1200, 800));
    await dragFirstPoolImageToCanvas(appPage);
    await waitForCanvasImages(appPage, 1);
    // A photo dropped at its own size prints at exactly 300 PPI. Zooming in lowers that.
    expect(await isLowResBadgeVisible(appPage)).toBe(false);
    await cropFirstElement(appPage, { ...CROP, zoom: 2 });
    await expect.poll(() => isLowResBadgeVisible(appPage)).toBe(true);
  });

  test('exports an asset-backed spread that matches the editor', async ({ appPage }) => {
    test.setTimeout(60_000);
    await uploadPhoto(appPage, 'photo.png', await createPhoto(appPage, 3000, 2000));
    await dragFirstPoolImageToCanvas(appPage);
    await waitForCanvasImages(appPage, 1);
    const editor = await cropFirstElement(appPage, CROP);
    const box = await appPage.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const objects = (window as any).__FABRIC_CANVAS__.getObjects();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return objects.find((object: any) => object.pageElement?.type === 'image').pageElement.box;
    });

    const png = await exportSpreadPng(appPage);
    expectSameColors(await sampleExport(appPage, png, box), editor);
  });

  test('exports every image orientation as the editor shows it', async ({ page }) => {
    test.setTimeout(60_000);
    const orientations = [
      [1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0],
      [-1, 0, 0, 1], [1, 0, 0, -1], [0, 1, 1, 0], [0, -1, -1, 0],
    ];
    const elements = orientations.map((orientation, index) => {
      const [left, top] = [[0.02, 0.27, 0.53, 0.78][index % 4], index < 4 ? 0.03 : 0.53];
      return oldElement(`image-${index}`, [left, top, left + 0.2, top + 0.44], {
        ...oldUrls('gradient'), sourceId: 'uploaded', sourceImageId: 'gradient.png', contentTransform: { ...CROP, orientation },
      });
    });
    await seedOldDatabase(
      page,
      [{ id: 'gradient', bytes: await createGradientPhoto(page), filename: 'gradient.png' }],
      [oldAlbum('orientations', elements)],
    );
    await openApp(page);
    const editor = await waitForCanvasImages(page, orientations.length);

    const png = await exportSpreadPng(page);
    for (const [index, element] of elements.entries()) {
      await test.step(`orientation [${orientations[index]}]`, async () => {
        expectSameColors(await sampleExport(page, png, element.box), editor[index]);
      });
    }
  });

  test('imports the same Google Photos item twice as one asset', async ({ appPage }) => {
    const [first, second] = await appPage.evaluate(async () => {
      const importOnce = () => new Promise<{ event: string; imported: Json[] }>((resolve) => {
        const worker = new Worker('/src/workers/googlePhotosImportWorker.ts?worker_file&type=module', { type: 'module' });
        worker.onmessage = ({ data }) => {
          if (data.event !== 'progress') resolve(data);
        };
        // The worker appends "=d" or "=w..-h.." to baseUrl, which ends up in the data URL's body.
        worker.postMessage({
          accessToken: 'token',
          items: [{ sourceImageId: 'g1', filename: 'g.svg', mimeType: 'image/svg+xml', width: 100, height: 50, baseUrl: 'data:image/svg+xml,photo' }],
          thumbnailMaxWidth: 100,
          thumbnailMaxHeight: 100,
        });
      });
      return [await importOnce(), await importOnce()];
    });
    expect(first.event).toBe('complete');
    expect(first.imported[0].assetId).toMatch(STORED_ASSET_ID);
    expect(second.imported[0].assetId).toBe(first.imported[0].assetId);
    const assets = await readStore(appPage, 'assets');
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({ sourceId: 'google-photos', sourceImageId: 'g1' });
  });

  test('an import updates other versions of its photos on all pages, but not while something is being edited', async ({ appPage }) => {
    const result = await appPage.evaluate(async () => {
      const [storePath, updatePath, holdPath] = ['/src/states/albumStore.ts', '/src/services/photoUpdate.ts', '/src/services/sync/editHold.ts'];
      const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
      const { updatePlacedPhotos } = await import(/* @vite-ignore */ updatePath);
      const { holdAlbum } = await import(/* @vite-ignore */ holdPath);
      const store = useAlbumStore.getState;
      const box = { x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.4 };
      const place = (spreadId: string, id: string, content: object) => store().addElement(spreadId, {
        id, type: 'image', rotation: 10, box,
        content: { sourceId: 'google-photos', originalWidth: 600, originalHeight: 400, contentTransform: { zoom: 2, panX: 0.1, panY: 0.9 }, ...content },
      });
      store().addSpread();
      const [first, second] = store().album.spreads;
      place(first.id, 'edited', { sourceImageId: 'a', assetId: 'dummy-ff0000-600x400' });
      place(second.id, 'edited-again', { sourceImageId: 'a', assetId: 'dummy-ff0000-600x400' });
      place(first.id, 'same', { sourceImageId: 'b', assetId: 'dummy-00ff00-600x400' });
      place(first.id, 'not-imported', { sourceImageId: 'c', assetId: 'dummy-ff0000-600x400' });
      place(first.id, 'other-source', { sourceId: 'dummy-colors', sourceImageId: 'a', assetId: 'dummy-ff0000-600x400' });
      place(first.id, 'empty', { sourceImageId: 'a', assetId: null, isPlaceholder: true });

      const read = () => Object.fromEntries(store().album.spreads.flatMap((spread: Json) => spread.elements)
        .map(({ id, ...element }: Json) => [id, element]));
      const versions = () => store().album.spreads.map((spread: Json) => spread.versionId);
      const before = read();
      const oldVersions = versions();
      const photos = [
        { sourceId: 'google-photos', sourceImageId: 'a', assetId: 'dummy-0000ff-300x400', width: 300, height: 400 },
        { sourceId: 'google-photos', sourceImageId: 'b', assetId: 'dummy-00ff00-600x400', width: 600, height: 400 },
      ];
      await updatePlacedPhotos('another-album', 'Google Photos', photos);
      const afterOther = read();

      const release = holdAlbum();
      const update = updatePlacedPhotos(store().album.id, 'Google Photos', photos);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const whileHeld = read();
      release();
      await update;
      const after = read();
      const newVersions = versions();
      store().undo();
      return { before, afterOther, whileHeld, after, undone: read(), changedVersions: newVersions.map((id: string, i: number) => id !== oldVersions[i]) };
    });

    expect(result.afterOther).toEqual(result.before);
    expect(result.whileHeld).toEqual(result.before);
    const latest = { assetId: 'dummy-0000ff-300x400', originalWidth: 300, originalHeight: 400, originalAspectRatio: 0.75 };
    const updated = (element: Json) => ({ ...element, content: { ...element.content, ...latest } });
    expect(result.after).toEqual({
      ...result.before,
      edited: updated(result.before.edited),
      'edited-again': updated(result.before['edited-again']),
    });
    expect(result.changedVersions.slice(0, 2)).toEqual([true, true]);
    expect(result.undone).toEqual(result.before);
    await expect(appPage.getByTestId('sync-notice')).toHaveText(/^1 photo on your pages was updated from Google Photos\./);
  });

  test('lists assets that no album references', async ({ appPage }) => {
    await uploadPhoto(appPage, 'used.png', await createPhoto(appPage, 600, 400));
    await expect.poll(async () => Object.values(await readAlbumData(appPage)).join()).toContain('sha256-');
    const [used] = await readStore<{ id: string }>(appPage, 'assets');
    const findUnreferenced = () => appPage.evaluate(async () => {
      const path = '/src/services/assetUsage.ts';
      return (await import(/* @vite-ignore */ path)).findUnreferencedAssetIds() as Promise<string[]>;
    });
    expect(await findUnreferenced()).toEqual([]);

    await appPage.evaluate(async () => {
      const path = '/src/states/albumStore.ts';
      (await import(/* @vite-ignore */ path)).useAlbumStore.getState().clearPool();
    });
    await expect.poll(findUnreferenced).toEqual([used.id]);
  });
});
