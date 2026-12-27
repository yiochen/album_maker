import type { Page } from 'playwright/test';
import { expect, test } from './fixtures';

const getSlots = (page: Page): Promise<string[]> => page.evaluate(async () => {
  const { useAlbumStore } = await import('/src/states/albumStore.ts' as string);
  return useAlbumStore.getState().album.spreads[0].elements.map((element: { layoutSlot?: string }) => element.layoutSlot);
});

test('covers have their own filter, and replace each other', async ({ appPage: page }) => {
  await page.getByTestId('nav-templates').click();
  await page.getByTestId('layout-filter-covers').click();
  await expect(page.locator('[data-testid^="layout-option-"]')).toHaveCount(12);
  await page.getByTestId('layout-option-cover-arch').click();
  await expect.poll(() => getSlots(page)).toEqual(['decoration', 'decoration', 'photo', 'title', 'subtitle']);

  await page.getByTestId('nav-templates').click();
  await page.getByTestId('layout-filter-covers').click();
  await page.getByTestId('layout-option-cover-full-photo').click();
  await expect.poll(() => getSlots(page)).toEqual(['photo', 'title', 'decoration', 'subtitle']);
});
