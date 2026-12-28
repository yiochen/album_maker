import type { Page } from 'playwright/test';
import { applySelectedImageTemplate, expect, openAlbumSettings, openSelectedLayoutsPanelViaSelection, test } from './fixtures';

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

test('a layout keeps photos and text of the page, and can be mirrored', async ({ appPage: page }) => {
  const getImages = () => page.evaluate(async () => {
    const { useAlbumStore } = await import('/src/states/albumStore.ts' as string);
    return useAlbumStore.getState().album.spreads[0].elements
      .filter(({ type }: { type: string }) => type === 'image')
      .map(({ box, content }: { box: { x1: number }; content: { assetId: string | null } }) => ({ x: box.x1, assetId: content.assetId }));
  });
  await openSelectedLayoutsPanelViaSelection(page, [0, 1]);
  await applySelectedImageTemplate(page, 'two-image-full-bleed-vertical');
  await expect.poll(getImages).toHaveLength(2);
  const before = await getImages();
  expect(before[0].x).toBeLessThan(before[1].x);

  await page.locator('.canvas-page-highlight-right').waitFor();
  await page.evaluate(async () => {
    const { useUIStore } = await import('/src/states/uiStore.ts' as string);
    useUIStore.getState().setSelectedPageSide('left');
  });
  await page.getByTestId('nav-templates').click();
  await page.getByTestId('layout-mirror').click();
  await expect.poll(async () => { const [a, b] = await getImages(); return a.x > b.x; }).toBe(true);

  await page.getByTestId('layout-option-three-image-right-stack').click();
  await expect.poll(getImages).toHaveLength(3);
  expect((await getImages()).map(({ assetId }) => assetId)).toEqual([...before.map(({ assetId }) => assetId), null]);
});
