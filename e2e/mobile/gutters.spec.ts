import type { Page } from 'playwright/test';
import {
  centerOf, elementLocator, expect, getElements, makePage, reloadAfterSave, test, touchDrag, withTouch,
} from './fixtures';

const gutters = (page: Page, axis: 'x' | 'y') => page.locator(`[data-testid="mobile-gutter"][data-axis="${axis}"]`);

/** Boxes of the photos in page order, as shares of the page. */
async function readBoxes(page: Page) {
  const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
  return Promise.all((await getElements(page, 'image')).map(async ({ id }) => {
    const box = (await elementLocator(page, id).boundingBox())!;
    return {
      left: (box.x - paper.x) / paper.width,
      right: (box.x + box.width - paper.x) / paper.width,
      top: (box.y - paper.y) / paper.height,
      bottom: (box.y + box.height - paper.y) / paper.height,
    };
  }));
}

async function pageWidth(page: Page) {
  return (await page.getByTestId('mobile-page-left').boundingBox())!.width;
}

test.describe('Mobile gutters', () => {
  test('dragging a gutter resizes both neighbours and is one undo step', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first, second] = await readBoxes(page);
    const gap = second.left - first.right;
    const width = await pageWidth(page);
    await expect(gutters(page, 'x')).toHaveCount(1);
    await expect(gutters(page, 'y')).toHaveCount(0);

    const grip = await centerOf(gutters(page, 'x'));
    await touchDrag(page, grip, { x: grip.x - 80, y: grip.y });
    await expect.poll(async () => (await readBoxes(page))[0].right).toBeCloseTo(first.right - 80 / width, 2);
    const [narrow, wide] = await readBoxes(page);
    expect(wide.left - narrow.right).toBeCloseTo(gap, 3);
    expect([narrow.left, wide.right]).toEqual([first.left, second.right]);

    await page.getByTestId('mobile-undo').tap();
    await expect.poll(async () => (await readBoxes(page))[0].right).toBeCloseTo(first.right, 4);
    await expect(page.getByTestId('mobile-element')).toHaveCount(2);
    await page.getByTestId('mobile-redo').tap();
    await expect.poll(async () => (await readBoxes(page))[0].right).toBeCloseTo(narrow.right, 4);

    const [{ id }] = await getElements(page, 'image');
    await reloadAfterSave(page, `"id":"${id}"`);
    await expect.poll(async () => (await readBoxes(page))[0]?.right).toBeCloseTo(narrow.right, 4);
  });

  test('snaps to a third and shows the share while dragging', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const width = await pageWidth(page);
    const grip = await centerOf(gutters(page, 'x'));
    const label = page.getByTestId('mobile-gutter-label');
    await withTouch(page, async (touch) => {
      await touch.start([grip]);
      await touch.move([{ x: grip.x - width * 0.1, y: grip.y }]);
      await expect(label).toHaveText('40%');
      await touch.move([{ x: grip.x - width * 0.155, y: grip.y }]);
      await expect(label).toHaveText('⅓');
      await touch.end();
    });
    await expect(label).toHaveCount(0);
    await expect.poll(async () => {
      const [first, second] = await readBoxes(page);
      const [a, b] = [first.right - first.left, second.right - second.left];
      return a / (a + b);
    }).toBeCloseTo(1 / 3, 3);
  });

  test('moves every photo that touches the line', async ({ mobilePage: page }) => {
    // One tall photo next to two stacked ones.
    await makePage(page, [0, 1, 2], 'three-image-full-bleed-right-stack');
    const before = await readBoxes(page);
    await expect(gutters(page, 'x')).toHaveCount(1);
    await expect(gutters(page, 'y')).toHaveCount(1);

    const grip = await centerOf(gutters(page, 'x'));
    await touchDrag(page, grip, { x: grip.x - 70, y: grip.y });
    await expect.poll(async () => (await readBoxes(page))[0].right).toBeLessThan(before[0].right - 0.1);
    const [tall, upper, lower] = await readBoxes(page);
    expect(upper.left).toBeCloseTo(lower.left, 4);
    expect(upper.left - tall.right).toBeCloseTo(before[1].left - before[0].right, 3);

    const stackGrip = await centerOf(gutters(page, 'y'));
    await touchDrag(page, stackGrip, { x: stackGrip.x, y: stackGrip.y + 60 });
    await expect.poll(async () => (await readBoxes(page))[1].bottom).toBeGreaterThan(upper.bottom + 0.05);
    expect((await readBoxes(page))[0]).toEqual(tall);
  });

  test('a photo cannot be dragged away to nothing', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const grip = await centerOf(gutters(page, 'x'));
    await touchDrag(page, grip, { x: 2, y: grip.y });
    await expect.poll(async () => (await readBoxes(page))[0].right).toBeLessThan(0.1);
    const [first] = await readBoxes(page);
    expect(first.right - first.left).toBeGreaterThan(0.04);
  });

  test('a second finger drops the drag', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const before = await readBoxes(page);
    const grip = await centerOf(gutters(page, 'x'));
    await withTouch(page, async (touch) => {
      await touch.start([grip]);
      await touch.move([{ x: grip.x - 60, y: grip.y }]);
      await expect(page.getByTestId('mobile-gutter-label')).toBeVisible();
      await touch.start([{ x: grip.x - 60, y: grip.y }, { x: grip.x + 60, y: grip.y + 60 }]);
      await expect(page.getByTestId('mobile-gutter-label')).toHaveCount(0);
      await touch.end();
    });
    expect(await readBoxes(page)).toEqual(before);
  });

  test('a tap on a gutter reaches the photo below', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-spread-open').first().tap();
    await page.getByTestId('mobile-tool-layout').tap();
    await page.getByTestId('mobile-layout-count-2').tap();
    await page.getByTestId('mobile-layout-two-image-full-bleed-vertical').tap();
    await page.getByTestId('mobile-layout-sheet-close').tap();
    const { x, y } = await centerOf(gutters(page, 'x'));
    await page.touchscreen.tap(x - 8, y);
    await expect(page.getByTestId('mobile-photo-sheet')).toContainText('Choose a photo');
  });
});
