import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { expect, makePage, test } from './fixtures';

test.describe('Mobile export', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    await page.getByTestId('mobile-back').tap();
    await page.getByTestId('mobile-export').tap();
    await page.getByRole('button', { name: 'Next' }).tap();
  });

  test('saves pages at print resolution', async ({ mobilePage: page }) => {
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

  test('says which pages are missing when some fail', async ({ mobilePage: page }) => {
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
