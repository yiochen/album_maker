import type { Page } from 'playwright/test';
import { expect, reloadAfterSave, test } from './fixtures';

const setLimit = (page: Page, maxPages: number) => page.evaluate(async (limit) => {
  const storePath = '/src/states/albumStore.ts';
  (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState().setSettings({ maxPages: limit });
}, maxPages);

test.describe('Page limit', () => {
  test('new albums get the highest, and it can be changed in the menu', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-menu').tap();
    await expect(page.getByTestId('mobile-page-limit')).toContainText('200 pages');
    await page.getByTestId('mobile-page-limit').tap();
    await expect(page.getByTestId('mobile-page-limit-200')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mobile-page-limit-60').tap();
    await expect(page.getByTestId('mobile-page-limit-sheet')).toHaveCount(0);
    await reloadAfterSave(page, '"maxPages":60');
    await page.getByTestId('mobile-menu').tap();
    await expect(page.getByTestId('mobile-page-limit')).toContainText('60 pages');
  });

  test('a full album leads to the limit', async ({ mobilePage: page }) => {
    const spreads = page.getByTestId('mobile-spread-open');
    const pageCount = (await spreads.count()) * 2;
    await setLimit(page, pageCount + 20);
    const add = page.getByTestId('mobile-new-spread');
    for (let count = 0; count < 10; count++) await add.tap();
    await expect(spreads).toHaveCount(pageCount / 2 + 10);

    await expect(add).toContainText(`Page limit reached (${pageCount + 20})`);
    await add.tap();
    await expect(page.getByTestId('mobile-page-limit-20')).toBeDisabled();
    await page.getByTestId('mobile-page-limit-40').tap();
    await expect(add).toHaveText('New spread');
    await add.tap();
    await expect(spreads).toHaveCount(pageCount / 2 + 11);
  });
});
