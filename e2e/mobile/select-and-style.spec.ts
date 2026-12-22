import type { Page } from 'playwright/test';
import {
  centerOf, elementLocator, expect, getAssetIds, getElements, makePage, readCanvasColor, reloadAfterSave,
  swipeStage, tapElement, test, waitUntilStill, withTouch,
} from './fixtures';

const pill = (page: Page) => page.getByTestId('mobile-pill');

/** Holds the first element until it lifts, then drags it to the second one. */
async function dragToSwap(page: Page, fromId: string, toId: string) {
  await waitUntilStill(elementLocator(page, fromId));
  const from = await centerOf(elementLocator(page, fromId));
  const to = await centerOf(elementLocator(page, toId));
  await withTouch(page, async (touch) => {
    await touch.start([from]);
    await expect(page.getByTestId('mobile-swap-ghost')).toBeVisible();
    await touch.move([{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }]);
    await touch.move([to]);
    await touch.end();
  });
  await expect(page.getByTestId('mobile-swap-ghost')).toHaveCount(0);
}

test.describe('Mobile selection, swapping and styles', () => {
  test('a tap selects a photo and shows its actions', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first] = await getElements(page, 'image');
    await tapElement(page, first.id);
    await expect(elementLocator(page, first.id)).toHaveAttribute('data-selected', 'true');
    await expect(pill(page)).toContainText('Crop');
    await tapElement(page, first.id);
    await expect(pill(page)).toHaveCount(0);

    await tapElement(page, first.id);
    await expect(pill(page)).toBeVisible();
    await swipeStage(page, 'left');
    await expect(pill(page)).toHaveCount(0);
  });

  test('crop, replace and remove', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first] = await getElements(page, 'image');
    const [, secondAsset] = await getAssetIds(page);

    await tapElement(page, first.id);
    await page.getByTestId('mobile-action-crop').tap();
    await expect(page.getByTestId('mobile-crop')).toBeVisible();
    await page.getByTestId('mobile-crop-done').tap();

    await tapElement(page, first.id);
    await page.getByTestId('mobile-action-replace').tap();
    await page.getByTestId('mobile-photo').nth(5).tap();
    await expect.poll(async () => (await getAssetIds(page))[0]).not.toBe(first.assetId);
    expect((await getAssetIds(page))[1]).toBe(secondAsset);

    await page.getByTestId('mobile-action-remove').tap();
    await expect(elementLocator(page, first.id)).toHaveAttribute('data-empty', 'true');
    await expect(pill(page)).toHaveCount(0);
    await page.getByTestId('mobile-undo').tap();
    await expect(elementLocator(page, first.id)).toHaveAttribute('data-empty', 'false');
  });

  test('a long press lifts a photo, and dropping it on another swaps them', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const before = await getElements(page, 'image');
    await dragToSwap(page, before[0].id, before[1].id);
    await expect.poll(() => getAssetIds(page)).toEqual([before[1].assetId, before[0].assetId]);
    expect((await getElements(page, 'image')).map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => getAssetIds(page)).toEqual(before.map(({ assetId }) => assetId));
  });

  test('a photo moves into an empty frame', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first, second] = await getElements(page, 'image');
    await tapElement(page, second.id);
    await page.getByTestId('mobile-action-remove').tap();
    await expect(elementLocator(page, second.id)).toHaveAttribute('data-empty', 'true');
    await dragToSwap(page, first.id, second.id);
    await expect(elementLocator(page, first.id)).toHaveAttribute('data-empty', 'true');
    await expect(elementLocator(page, second.id)).toHaveAttribute('data-asset-id', first.assetId!);
  });

  test('dropping a photo anywhere else changes nothing', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const before = await getAssetIds(page);
    const [first] = await getElements(page, 'image');
    const from = await centerOf(elementLocator(page, first.id));
    await withTouch(page, async (touch) => {
      await touch.start([from]);
      await expect(page.getByTestId('mobile-swap-ghost')).toBeVisible();
      await touch.move([{ x: from.x, y: 80 }]);
      await touch.end();
    });
    await expect(page.getByTestId('mobile-swap-ghost')).toHaveCount(0);
    expect(await getAssetIds(page)).toEqual(before);
  });

  test('styles one photo, then all on the page, and keeps them after a reload', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first, second] = await getElements(page, 'image');
    await tapElement(page, first.id);
    await page.getByTestId('mobile-action-style').tap();
    await page.getByTestId('mobile-shadow-lifted').tap();
    await page.getByTestId('mobile-border-color-111111').tap();
    await expect(page.getByTestId('mobile-border-width')).toHaveValue('6');

    // Tapping another photo styles that one instead.
    await tapElement(page, second.id);
    await expect(page.getByTestId('mobile-shadow-none')).toHaveAttribute('aria-pressed', 'true');
    await tapElement(page, first.id);
    await expect(page.getByTestId('mobile-shadow-lifted')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mobile-style-apply-all').tap();
    await tapElement(page, second.id);
    await expect(page.getByTestId('mobile-shadow-lifted')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mobile-border-color-111111')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mobile-undo').tap();
    await expect(page.getByTestId('mobile-shadow-none')).toHaveAttribute('aria-pressed', 'true');

    await reloadAfterSave(page, '"shadowPreset":"lifted"');
    await tapElement(page, first.id);
    await page.getByTestId('mobile-tool-style').tap();
    await expect(page.getByTestId('mobile-shadow-lifted')).toHaveAttribute('aria-pressed', 'true');
  });

  test('one slide of the border width is one undo step', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first] = await getElements(page, 'image');
    await tapElement(page, first.id);
    await page.getByTestId('mobile-action-style').tap();
    const slider = page.getByTestId('mobile-border-width');
    await waitUntilStill(slider);
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    await withTouch(page, async (touch) => {
      await touch.start([{ x: box.x + 10, y }]);
      for (let step = 1; step <= 6; step++) await touch.move([{ x: box.x + 10 + step * 25, y }]);
      await touch.end();
    });
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(5);
    await page.getByTestId('mobile-undo').tap();
    await expect(slider).toHaveValue('0');
  });

  test('the page background is painted, also in the storyboard', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-spread-open').first().tap();
    await page.getByTestId('mobile-tool-style').tap();
    await page.getByTestId('mobile-page-background-dfe6da').tap();
    await expect.poll(() => readCanvasColor(page, 0.25, 0.25)).toEqual([223, 230, 218]);
    await expect.poll(() => readCanvasColor(page, 0.75, 0.25)).toEqual([223, 230, 218]);
    await page.getByTestId('mobile-page-style-sheet-close').tap();
    await page.getByTestId('mobile-back').tap();

    await expect.poll(() => page.getByTestId('mobile-spread-card').first().locator('img').evaluate((node) => {
      const image = node as HTMLImageElement;
      if (!image.complete || !image.naturalWidth) return null;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((value) => Math.round(value / 4));
    })).toEqual([223, 230, 218].map((value) => Math.round(value / 4)));
  });
});
