import type { Page } from 'playwright/test';
import { centerOf, doubleTap, elementLocator, expect, getElements, makePage, pinch, reloadAfterSave, test, touchDrag } from './fixtures';

const frame = (page: Page) => page.getByTestId('mobile-crop-frame');

async function readCrop(page: Page) {
  const { zoom, panX, panY } = await frame(page).evaluate((node) => ({ ...(node as HTMLElement).dataset }));
  return { zoom: Number(zoom), panX: Number(panX), panY: Number(panY) };
}

/** Opens crop mode on the first photo of the page. */
async function openCrop(page: Page) {
  const [photo] = await getElements(page, 'image');
  await doubleTap(page, elementLocator(page, photo.id));
  await expect(page.getByTestId('mobile-crop')).toBeVisible();
}

test.describe('Mobile crop mode', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    // Landscape photos in tall frames, so there is room to pan sideways but not up and down.
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    await openCrop(page);
  });

  test('one finger pans, and stops at the edge of the photo', async ({ mobilePage: page }) => {
    expect(await readCrop(page)).toEqual({ zoom: 1, panX: 0.5, panY: 0.5 });
    const center = await centerOf(frame(page));

    await touchDrag(page, center, { x: center.x - 40, y: center.y + 30 });
    const panned = await readCrop(page);
    expect(panned.panX).toBeGreaterThan(0.5);
    expect(panned.panX).toBeLessThan(1);
    expect(panned).toMatchObject({ zoom: 1, panY: 0.5 });

    for (let i = 0; i < 4; i++) await touchDrag(page, center, { x: center.x + 150, y: center.y });
    expect((await readCrop(page)).panX).toBe(0);
  });

  test('the photo follows the finger', async ({ mobilePage: page }) => {
    const image = frame(page).locator('img');
    const before = (await image.boundingBox())!;
    const center = await centerOf(frame(page));
    await touchDrag(page, center, { x: center.x - 40, y: center.y });
    const after = (await image.boundingBox())!;
    expect(after.x - before.x).toBeCloseTo(-40, 0);
  });

  test('a pinch zooms around the fingers and is one undo step', async ({ mobilePage: page }) => {
    const image = frame(page).locator('img');
    const before = (await image.boundingBox())!;
    const center = await centerOf(frame(page));
    const pinchAt = { x: center.x, y: center.y - 100 };
    await pinch(page, pinchAt, 60, 120);

    const { zoom } = await readCrop(page);
    expect(zoom).toBeCloseTo(2, 1);
    const after = (await image.boundingBox())!;
    const spotBefore = (pinchAt.y - before.y) / before.height;
    const spotAfter = (pinchAt.y - after.y) / after.height;
    expect(spotAfter).toBeCloseTo(spotBefore, 2);

    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => readCrop(page)).toEqual({ zoom: 1, panX: 0.5, panY: 0.5 });
    await page.getByTestId('mobile-redo').tap();
    await expect.poll(async () => (await readCrop(page)).zoom).toBeCloseTo(2, 1);
  });

  test('zoom stays between fitting the frame and the limit', async ({ mobilePage: page }) => {
    const center = await centerOf(frame(page));
    await pinch(page, center, 30, 160);
    expect((await readCrop(page)).zoom).toBe(3);
    await pinch(page, center, 160, 20);
    expect((await readCrop(page)).zoom).toBe(1);
  });

  test('pan and zoom survive a reload', async ({ mobilePage: page }) => {
    const center = await centerOf(frame(page));
    await pinch(page, center, 60, 110);
    await touchDrag(page, center, { x: center.x + 30, y: center.y + 20 });
    const saved = await readCrop(page);
    expect(saved.zoom).toBeGreaterThan(1.5);
    expect(saved.panX).toBeLessThan(0.5);
    expect(saved.panY).toBeLessThan(0.5);
    await page.getByTestId('mobile-crop-done').tap();
    await expect(page.getByTestId('mobile-crop')).toHaveCount(0);

    await reloadAfterSave(page, `"zoom":${saved.zoom}`);
    await expect(page.getByTestId('mobile-element')).toHaveCount(2);
    await openCrop(page);
    expect(await readCrop(page)).toEqual(saved);
  });

  test('slider, rotate and reset', async ({ mobilePage: page }) => {
    const slider = page.getByTestId('mobile-crop-zoom');
    await slider.fill('2.5');
    await slider.blur();
    expect((await readCrop(page)).zoom).toBe(2.5);
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(async () => (await readCrop(page)).zoom).toBe(1);

    const image = frame(page).locator('img');
    const landscape = (await image.boundingBox())!;
    expect(landscape.width).toBeGreaterThan(landscape.height);
    await page.getByTestId('mobile-crop-rotate').tap();
    await expect.poll(async () => {
      const box = (await image.boundingBox())!;
      return box.width < box.height;
    }).toBe(true);
    await page.getByTestId('mobile-crop-reset').tap();
    await expect.poll(async () => (await image.boundingBox())!.width).toBeCloseTo(landscape.width, 0);
  });

  test('the rest of the page is locked, and tapping it ends the crop', async ({ mobilePage: page }) => {
    const [, second] = await getElements(page, 'image');
    const outside = await centerOf(elementLocator(page, second.id));
    await touchDrag(page, outside, { x: outside.x - 120, y: outside.y });
    await expect(page.getByTestId('mobile-crop')).toBeVisible();
    await expect(page.getByTestId('mobile-page-left')).toHaveAttribute('data-focused', 'true');
    await expect(page.getByTestId('mobile-toolbar')).toHaveCount(0);

    await page.touchscreen.tap(outside.x, outside.y);
    await expect(page.getByTestId('mobile-crop')).toHaveCount(0);
    await expect(page.getByTestId('mobile-toolbar')).toBeVisible();
  });
});
