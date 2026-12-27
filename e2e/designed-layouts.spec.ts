import type { Page } from 'playwright/test';
import { expect, openAlbumSettings, test } from './fixtures';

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

test('shuffle changes the layout, and a theme its colors', async ({ appPage: page }) => {
  await page.getByTestId('nav-templates').click();
  await expect(page.getByTestId('layout-shuffle')).toHaveCount(0);
  await page.getByTestId('layout-option-cover-arch').click();
  await expect.poll(() => getSlots(page)).toHaveLength(5);
  await page.getByTestId('nav-templates').click();
  await page.getByTestId('layout-shuffle').click();
  await expect.poll(async () => (await getSlots(page)).join()).not.toBe('decoration,decoration,photo,title,subtitle');
  expect(await getSlots(page)).toEqual(expect.arrayContaining(['photo', 'title', 'subtitle']));

  await openAlbumSettings(page);
  await page.getByTestId('color-theme-berry').click();
  await expect(page.getByTestId('color-theme-berry')).toHaveAttribute('aria-pressed', 'true');
});
