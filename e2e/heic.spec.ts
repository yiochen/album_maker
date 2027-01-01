import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright/test';
import { expect, openImagePool, test } from './fixtures';

const data = (name: string) => path.join(import.meta.dirname, 'data', name);

const openUploads = async (page: Page) => {
  await openImagePool(page);
  await page.getByTestId('source-selector').selectOption('uploaded');
  return page.getByTestId('file-upload-input');
};

test('HEIC photos are added, also HDR ones from recent iPhones and ones without a type', async ({ appPage: page }) => {
  const input = await openUploads(page);
  await input.setInputFiles([data('hdr.heic'), data('rotated.heic')]);
  const readAssets = () => page.evaluate(async () => {
    const dbPath = '/src/db/index.ts';
    const { db } = await import(/* @vite-ignore */ dbPath);
    const assets = (await db.assets.toArray()).filter((asset: { sourceId: string }) => asset.sourceId === 'uploaded');
    return Promise.all(assets.map(async (asset: { filename: string; mimeType: string; original: Blob; createdAt: number }) => {
      const bitmap = await createImageBitmap(asset.original);
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const corner = [...context.getImageData(20, 20, 1, 1).data].slice(0, 3).map((value) => Math.round(value / 255));
      return { taken: new Date(asset.createdAt).getFullYear() === 2024, filename: asset.filename, mimeType: asset.mimeType, width: bitmap.width, height: bitmap.height, corner };
    }));
  });
  const jpeg = { mimeType: 'image/jpeg', width: 1200, height: 1600, corner: [0, 0, 1] };
  await expect.poll(async () => (await readAssets()).sort((a, b) => a.filename.localeCompare(b.filename))).toEqual([
    { taken: true, filename: 'hdr.jpg', ...jpeg },
    { taken: false, filename: 'rotated.jpg', ...jpeg },
  ]);
});

test('a damaged HEIC photo is named, and the others are still added', async ({ appPage: page }) => {
  const photo = await readFile(data('hdr.heic'));
  await (await openUploads(page)).setInputFiles([
    { name: 'broken.heic', mimeType: 'image/heic', buffer: photo.subarray(0, 1000) },
    { name: 'fine.heic', mimeType: '', buffer: photo },
  ]);
  await expect(page.getByText('These photos could not be added')).toContainText('broken.heic');
  await expect(page.getByText('These photos could not be added')).not.toContainText('fine.heic');
  await expect(page.locator('[data-testid="pool-image"] img[alt="fine.heic"]')).toBeVisible();
});
