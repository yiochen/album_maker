import type { Page } from 'playwright/test';
import {
  addText, centerOf, elementLocator, expect, getElements, makePage, openSpread, pinch, swipeStage, tapElement, test, touchDrag,
  waitUntilStill, withTouch, type Point,
} from './fixtures';

const stage = (page: Page) => page.getByTestId('mobile-stage');
const leftPage = (page: Page) => page.getByTestId('mobile-page-left');
const toast = (page: Page) => page.getByTestId('mobile-toast');

/** Taps with several fingers side by side. `drift` moves them a little, as real fingers do. */
async function multiTap(page: Page, fingerCount: number, drift = 0): Promise<void> {
  const center = await centerOf(stage(page));
  const points = (offset: number): Point[] => Array.from({ length: fingerCount }, (_, index) => ({
    x: center.x + (index - (fingerCount - 1) / 2) * 70 + offset,
    y: center.y + offset,
  }));
  await withTouch(page, async (touch) => {
    await touch.start(points(0));
    if (drift) await touch.move(points(drift));
    await touch.end();
  });
}

async function readZoom(page: Page): Promise<number> {
  return Number(await stage(page).getAttribute('data-view-zoom'));
}

test.describe('Mobile gestures', () => {
  test('two fingers undo and three redo', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    await multiTap(page, 2, 5);
    await expect(page.getByTestId('mobile-element')).toHaveCount(0);
    await expect(toast(page)).toContainText('Undone');
    await multiTap(page, 3, 5);
    await expect(page.getByTestId('mobile-element')).toHaveCount(2);
    await expect(toast(page)).toContainText('Redone');
    await multiTap(page, 3);
    await expect(toast(page)).toContainText('Nothing to redo');
    // None of the fingers selected a photo or zoomed the page.
    await expect(page.getByTestId('mobile-pill')).toHaveCount(0);
    expect(await readZoom(page)).toBe(1);
  });

  test('two fingers undo the last crop without leaving crop mode', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const [photo] = await getElements(page, 'image');
    await tapElement(page, photo.id);
    await page.getByTestId('mobile-action-crop').tap();
    const frame = page.getByTestId('mobile-crop-frame');
    await pinch(page, await centerOf(frame), 60, 120);
    await expect.poll(async () => Number(await frame.getAttribute('data-zoom'))).toBeGreaterThan(1.8);
    await multiTap(page, 2, 5);
    await expect(frame).toHaveAttribute('data-zoom', '1');
  });

  test('pinching zooms the page, and one finger then moves it', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const before = (await leftPage(page).boundingBox())!;
    const center = await centerOf(stage(page));
    await pinch(page, center, 80, 160);
    await expect.poll(() => readZoom(page)).toBeCloseTo(2, 1);
    await waitUntilStill(leftPage(page));
    const zoomed = (await leftPage(page).boundingBox())!;
    expect(zoomed.width / before.width).toBeCloseTo(2, 1);
    expect((center.x - zoomed.x) / zoomed.width).toBeCloseTo((center.x - before.x) / before.width, 2);

    await touchDrag(page, center, { x: center.x - 80, y: center.y - 30 });
    await expect.poll(async () => (await leftPage(page).boundingBox())!.x).toBeCloseTo(zoomed.x - 80, 0);
    await expect(leftPage(page)).toHaveAttribute('data-focused', 'true');

    await pinch(page, center, 200, 60);
    await expect.poll(() => readZoom(page)).toBe(1);
    await waitUntilStill(leftPage(page));
    expect((await leftPage(page).boundingBox())!.x).toBeCloseTo(before.x, 0);
    await swipeStage(page, 'left');
    await expect(page.getByTestId('mobile-page-right')).toHaveAttribute('data-focused', 'true');
  });

  test('text and lines follow the finger on a zoomed page', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    await pinch(page, await centerOf(stage(page)), 80, 160);
    await waitUntilStill(leftPage(page));

    const gutter = page.getByTestId('mobile-gutter');
    const size = (await gutter.boundingBox())!;
    expect(size.width).toBeCloseTo(44, 0);
    const grip = await centerOf(gutter);
    await touchDrag(page, grip, { x: grip.x - 90, y: grip.y });
    await expect.poll(async () => (await centerOf(gutter)).x).toBeCloseTo(grip.x - 90, 0);

    const id = await addText(page, 'Near');
    const from = await centerOf(elementLocator(page, id));
    await touchDrag(page, from, { x: from.x, y: from.y + 60 });
    await expect.poll(async () => (await centerOf(elementLocator(page, id))).y).toBeCloseTo(from.y + 60, 0);
  });

  test('Back closes a sheet or crop mode and stays on the spread', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const [photo] = await getElements(page, 'image');
    // Chrome sends Android's Back and the Escape key through the same CloseWatcher.
    expect(await page.evaluate(() => 'CloseWatcher' in window)).toBe(true);

    await page.getByTestId('mobile-tool-layout').tap();
    await expect(page.getByTestId('mobile-layout-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mobile-layout-sheet')).toHaveCount(0);

    await tapElement(page, photo.id);
    await page.getByTestId('mobile-action-crop').tap();
    await expect(page.getByTestId('mobile-crop')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mobile-crop')).toHaveCount(0);
    await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
  });

  test('Back on a page asks once before leaving', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    // Playwright cannot swipe from the edge. Both go through the same CloseWatcher.
    await page.keyboard.press('Escape');
    await expect(toast(page)).toContainText('Go back again');
    await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('mobile-storyboard')).toBeVisible();
  });
});
