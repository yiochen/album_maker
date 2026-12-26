import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { readPdf } from '../pdf';
import { expect, makePage, test } from './fixtures';

test.describe('Mobile export', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    await page.getByTestId('mobile-back').tap();
    await page.getByTestId('mobile-menu').tap();
    await page.getByTestId('mobile-export').tap();
  });

  test('saves pages at print resolution', async ({ mobilePage: page }) => {
    await page.getByRole('button', { name: 'Next' }).tap();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Generate Export/ }).tap();
    const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
    expect(Object.keys(zip.files).sort()).toEqual(['001.jpeg', '002.jpeg']);
    const bytes = await zip.files['001.jpeg'].async('base64');
    const size = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      return [bitmap.width, bitmap.height];
    }, bytes);
    expect(size).toEqual([8 * 300, 10 * 300]);
    await expect(page.getByTestId('export-error-banner')).toHaveCount(0);
  });

  test('saves a PDF with pages of the printed size, in the order of the album', async ({ mobilePage: page }) => {
    await page.getByRole('button', { name: 'PDF' }).tap();
    await expect(page.getByLabel('PDF Filename')).toBeVisible();
    await expect(page.getByText('Individual Filename Template')).toHaveCount(0);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pdf-settings.png`, fullPage: true });
    await page.getByLabel('PDF Filename').fill('宝宝 2026');
    await page.getByRole('button', { name: 'Next' }).tap();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Generate Export/ }).tap();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('宝宝 2026.pdf');
    if (process.env.SHOT) await saved.saveAs(`${process.env.SHOT}/device.pdf`);
    const { pages } = readPdf(await readFile(await saved.path()));
    // 8 x 10 inches.
    expect(pages.map(({ size }) => size)).toEqual([[576, 720], [576, 720]]);
    const images = await page.evaluate((files) => Promise.all(files.map(async (data) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      context.drawImage(bitmap, -100, -100);
      return { size: [bitmap.width, bitmap.height], isBlank: context.getImageData(0, 0, 1, 1).data.every((value) => value > 250) };
    })), pages.map(({ image }) => image.toString('base64')));
    // The photos are on the first page.
    expect(images).toEqual([{ size: [2400, 3000], isBlank: false }, { size: [2400, 3000], isBlank: true }]);
    await expect(page.getByTestId('export-error-banner')).toHaveCount(0);
  });

  test('says which pages are missing when some fail', async ({ mobilePage: page }) => {
    await page.getByRole('button', { name: 'Next' }).tap();
    // Stands in for a worker that runs out of memory on one page.
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage as (this: Worker, message: unknown) => void;
      Worker.prototype.postMessage = function (this: Worker, message: { options?: { splitPage?: string } }) {
        if (message.options?.splitPage === 'right') this.dispatchEvent(new ErrorEvent('error', { message: 'out of memory' }));
        else post.call(this, message);
      } as typeof Worker.prototype.postMessage;
    });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Generate Export/ }).tap();
    const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
    expect(Object.keys(zip.files)).toEqual(['001.jpeg']);
    await expect(page.getByTestId('export-error-banner')).toContainText('002.jpeg');
  });
});
