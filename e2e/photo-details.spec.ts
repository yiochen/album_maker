import sharp from 'sharp';
import { toCameraInfo } from '../src/utils/cameraInfo';
import { getPrintSizes } from '../src/utils/printSize';
import { dragFirstPoolImageToCanvas, expect, getCanvasObjectCount, openImagePool, test } from './fixtures';

test('camera values are readable', () => {
  expect(toCameraInfo({ Make: 'SONY', Model: 'ILCE-7M4', FNumber: 2.8, ExposureTime: 0.004, ISO: 400, FocalLength: 35, FocalLengthIn35mmFormat: 35, Flash: 16 }))
    .toEqual({ camera: 'SONY ILCE-7M4', aperture: 'f/2.8', exposure: '1/250 s', iso: '400', focalLength: '35 mm', flash: 'Off' });
  expect(toCameraInfo({ Make: 'Canon\0', Model: 'Canon EOS R5', ExposureTime: 2.5, FocalLength: 6.81, FocalLengthIn35mmFormat: 24, Flash: 25 }))
    .toEqual({ camera: 'Canon EOS R5', exposure: '2.5 s', focalLength: '6.8 mm (like 24 mm on full frame)', flash: 'Fired' });
  expect(toCameraInfo({ FNumber: 0, Make: '', ISO: 'high' })).toBeNull();
});

test('print sizes are never rounded up', () => {
  expect(getPrintSizes({ width: 4000, height: 3000 }, 'inch')).toEqual({ sharp: '13.3 × 10 in', acceptable: '20 × 15 in' });
  expect(getPrintSizes({ width: 4000, height: 3000 }, 'cm')).toEqual({ sharp: '33.8 × 25.4 cm', acceptable: '50.8 × 38.1 cm' });
  expect(getPrintSizes({}, 'cm')).toBeNull();
});

test('a right click shows the details of a photo', async ({ appPage: page }) => {
  const buffer = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#3a6ea5' } }).withExif({
    IFD0: { Make: 'SONY', Model: 'ILCE-7M4' },
    IFD2: { DateTimeOriginal: '2026:07:04 23:30:00', FNumber: '28/10', ExposureTime: '1/250', ISOSpeedRatings: '400', FocalLength: '35/1' },
  }).jpeg().toBuffer();
  await openImagePool(page);
  await page.getByTestId('source-selector').selectOption('uploaded');
  await page.getByTestId('file-upload-input').setInputFiles([
    { name: 'lake.jpg', mimeType: 'image/jpeg', buffer },
    { name: 'plain.png', mimeType: 'image/png', buffer: await sharp(buffer).resize(300, 300).png().toBuffer() },
  ]);
  const photo = (name: string) => page.locator('[data-testid="pool-image"]').filter({ has: page.locator(`img[alt="${name}"]`) });
  const details = page.getByTestId('photo-details');
  await expect(photo('plain.png')).toBeVisible();

  await photo('lake.jpg').click({ button: 'right' });
  for (const text of ['SONY ILCE-7M4', 'f/2.8', '1/250 s', '400', '35 mm', '4 × 3 in', '6 × 4.5 in', '1200 × 900', 'lake.jpg', 'Uploaded', 'No page yet', '2026']) {
    await expect(details).toContainText(text);
  }
  await expect(details).not.toContainText('Camera clock');
  await expect(photo('lake.jpg')).toHaveAttribute('data-selected', 'false');
  await page.screenshot({ path: test.info().outputPath('desktop-details.png') });
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);

  await photo('plain.png').click({ button: 'right' });
  await expect(details).toContainText('This file has no camera information.');
  await expect(details).toContainText('Not known');
  await page.getByTestId('modal-close').click();

  const first = page.locator('[data-testid="pool-image"]').first();
  await dragFirstPoolImageToCanvas(page);
  await expect.poll(() => getCanvasObjectCount(page)).toBe(1);
  await first.click({ button: 'right' });
  await expect(details).toContainText('Page 1');
  await page.getByTestId('photo-details-page').click();
  await expect(details).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const storePath = '/src/states/uiStore.ts';
    const { currentSpreadIndex, selectedPageSide } = (await import(/* @vite-ignore */ storePath)).useUIStore.getState();
    return [currentSpreadIndex, selectedPageSide];
  })).toEqual([0, 'left']);
});
