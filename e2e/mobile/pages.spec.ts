import type { Page } from 'playwright/test';
import { centerOf, expect, getAssetIds, makePage, openSpread, readCanvasColor, reloadAfterSave, swipeStage, test, waitUntilStill, withTouch } from './fixtures';

const pageTitle = (page: Page) => page.getByTestId('mobile-page-title');
const spreadTitle = (page: Page) => page.getByTestId('mobile-spread-title');
const marker = (page: Page) => page.getByTestId('mobile-add-marker');

/** Swipes by `dx` and keeps the finger down until `whileDown` is through. */
async function swipeAndHold(page: Page, dx: number, whileDown: () => Promise<void>): Promise<void> {
  await waitUntilStill(page.getByTestId('mobile-current-spread'));
  const center = await centerOf(page.getByTestId('mobile-stage'));
  const startX = center.x - dx / 2;
  await withTouch(page, async (touch) => {
    await touch.start([{ x: startX, y: center.y }]);
    for (let step = 1; step <= 10; step++) await touch.move([{ x: startX + (dx * step) / 10, y: center.y }]);
    await whileDown();
    await touch.end();
  });
}

/** Far enough to count as a swipe, but nowhere near the next page. */
const A_BIT = 60;

const isReady = (page: Page) => () => expect(marker(page)).toHaveAttribute('data-phase', 'ready');

test.describe('Adding and deleting pages on a phone', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    const cards = page.getByTestId('mobile-spread-card');
    while (await cards.count() < 2) await page.getByTestId('mobile-new-spread').tap();
  });

  test('holding between two spreads adds a spread', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await swipeStage(page, 'left');
    await expect(pageTitle(page)).toHaveText('Right page · p2');
    await swipeAndHold(page, -A_BIT, async () => {
      await expect(marker(page)).toContainText('Hold to add a spread');
      await isReady(page)();
      await expect(marker(page)).toContainText('Release to add a spread');
    });
    await expect(marker(page)).toHaveCount(0);
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 3');
    await expect(pageTitle(page)).toHaveText('Left page · p3');

    // Undo comes back to where the swipe began.
    await expect(page.getByTestId('mobile-toast')).toContainText('Spread added');
    await page.getByTestId('mobile-toast-action').tap();
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 2');
    await expect(pageTitle(page)).toHaveText('Right page · p2');
  });

  test('holding past both ends adds a spread there', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await swipeAndHold(page, A_BIT, isReady(page));
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 3');
    for (let i = 0; i < 5; i++) await swipeStage(page, 'left');
    await expect(pageTitle(page)).toHaveText('Right page · p6');
    await swipeAndHold(page, -A_BIT, isReady(page));
    await expect(spreadTitle(page)).toHaveText('Spread 4 of 4');
  });

  test('a swipe without holding, or that goes on after it, only changes the page', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await swipeAndHold(page, -A_BIT, async () => undefined);
    await expect(pageTitle(page)).toHaveText('Right page · p2');

    await waitUntilStill(page.getByTestId('mobile-current-spread'));
    const { y } = await centerOf(page.getByTestId('mobile-stage'));
    await withTouch(page, async (touch) => {
      await touch.start([{ x: 300, y }]);
      await touch.move([{ x: 270, y }]);
      await touch.move([{ x: 240, y }]);
      await isReady(page)();
      await touch.move([{ x: 200, y }]);
      await expect(marker(page)).toHaveAttribute('data-phase', 'holding');
      await touch.end();
    });
    await expect(pageTitle(page)).toHaveText('Left page · p3');
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 2');

    // Going back to where the swipe began cancels everything.
    await waitUntilStill(page.getByTestId('mobile-current-spread'));
    await withTouch(page, async (touch) => {
      await touch.start([{ x: 200, y }]);
      await touch.move([{ x: 260, y }]);
      await isReady(page)();
      await touch.move([{ x: 205, y }]);
      await expect(marker(page)).toHaveCount(0);
      await touch.end();
    });
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 2');
    await expect(pageTitle(page)).toHaveText('Left page · p3');
  });

  test('in the whole spread view, holding adds spreads', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-whole-spread').tap();
    await swipeAndHold(page, -A_BIT, async () => {
      await isReady(page)();
      const label = (await marker(page).locator('span').boundingBox())!;
      expect(label.x + label.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    });
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 3');
  });

  test('holding at the fold adds a page, and undo stays on the page', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const [assetId] = await getAssetIds(page);
    await swipeAndHold(page, -A_BIT, async () => {
      await isReady(page)();
      await expect(marker(page)).toContainText('Release to add a page');
    });
    await expect(page.getByTestId('mobile-toast')).toContainText('Page 2 added');
    await expect(pageTitle(page)).toHaveText('Right page · p2');
    await expect.poll(() => getAssetIds(page)).toEqual([assetId]);

    // The buttons in the header take the open spread away, too.
    await page.getByTestId('mobile-undo').tap();
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 2');
    await page.getByTestId('mobile-redo').tap();
    await expect(page.getByTestId('mobile-toast')).toHaveCount(0);
    await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
    await expect.poll(() => getAssetIds(page)).toEqual([assetId]);
    await reloadAfterSave(page, assetId!);
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 2');
    await expect.poll(() => getAssetIds(page)).toEqual([assetId]);
  });

  test('the Pages sheet adds and deletes pages', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const [assetId] = await getAssetIds(page);
    const choose = async (id: string) => {
      await page.getByTestId('mobile-tool-pages').tap();
      await page.getByTestId(`mobile-pages-${id}`).tap();
    };
    await choose('page-before');
    await expect(pageTitle(page)).toHaveText('Left page · p1');
    // The photo is on the right page now.
    const right = (await page.getByTestId('mobile-page-right').boundingBox())!;
    const photo = page.locator(`[data-testid="mobile-element"][data-asset-id="${assetId}"]`);
    await expect.poll(async () => Math.round((await photo.boundingBox())!.x - right.x)).toBeLessThanOrEqual(1);

    await choose('delete');
    await expect(page.getByTestId('mobile-toast')).toContainText('Page 1 deleted');
    await expect(pageTitle(page)).toHaveText('Left page · p1');
    await expect.poll(async () => Math.round(
      (await photo.boundingBox())!.x - (await page.getByTestId('mobile-page-left').boundingBox())!.x,
    )).toBe(0);

    await choose('spread-after');
    await expect(pageTitle(page)).toHaveText('Left page · p3');
    await choose('delete');
    await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
  });

  test('the Pages sheet deletes the spread, but never the last one', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const assetIds = await getAssetIds(page);
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-delete-spread').tap();
    await expect(page.getByTestId('mobile-toast')).toContainText('Spread 1 deleted');
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 1');
    await expect.poll(() => getAssetIds(page)).toEqual([]);
    await page.getByTestId('mobile-tool-pages').tap();
    await expect(page.getByTestId('mobile-pages-delete-spread')).toBeDisabled();
    await page.getByTestId('mobile-pages-sheet-close').tap();
    await page.getByTestId('mobile-undo').tap();
    // The open spread stays open, behind the one that is back.
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 2');

    // Deleting the last spread goes to the one before, and Undo in the message comes back.
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-delete-spread').tap();
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 1');
    await expect.poll(() => getAssetIds(page)).toEqual(assetIds);
    await page.getByTestId('mobile-toast-action').tap();
    await expect(spreadTitle(page)).toHaveText('Spread 2 of 2');
  });

  test('pages keep their own background', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    await page.getByTestId('mobile-tool-style').tap();
    await page.getByTestId('mobile-page-background-2b2a28').tap();
    await page.getByTestId('mobile-page-style-sheet-close').tap();
    const dark = [43, 42, 40];
    await expect.poll(() => readCanvasColor(page, 0.75, 0.5)).toEqual(dark);
    // Without page 1, page 2 is next to the plain page 3.
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-delete').tap();
    await expect(page.getByTestId('mobile-toast')).toContainText('Page 1 deleted');
    await expect.poll(() => readCanvasColor(page, 0.25, 0.5)).toEqual(dark);
    await expect.poll(() => readCanvasColor(page, 0.75, 0.5)).toEqual([255, 255, 255]);

    // Thumbnails use the renderer for exports.
    const colors = await page.evaluate(async () => {
      const storePath = '/src/states/albumStore.ts';
      const rendererPath = '/src/utils/spreadRenderer.ts';
      const { album } = (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState();
      const { drawSpread, getSpreadSize } = await import(/* @vite-ignore */ rendererPath);
      const { width, pageHeight } = getSpreadSize(album.settings, 20);
      const ctx = new OffscreenCanvas(width, pageHeight).getContext('2d')!;
      await drawSpread(ctx, album.spreads[0], album.settings, { ppi: 20, format: 'jpeg' }, { loadFonts: async () => undefined });
      return [0.25, 0.75].map((x) => [...ctx.getImageData(Math.round(width * x), 20, 1, 1).data.slice(0, 3)]);
    });
    expect(colors).toEqual([dark, [255, 255, 255]]);
  });

  test('a full album says so', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.evaluate(async () => {
      const storePath = '/src/states/albumStore.ts';
      (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState().setSettings({ maxPages: 4 });
    });
    await swipeAndHold(page, A_BIT, async () => {
      await expect(marker(page)).toHaveText('Album is full');
      await page.waitForTimeout(700);
    });
    await expect(spreadTitle(page)).toHaveText('Spread 1 of 2');
    await page.getByTestId('mobile-tool-pages').tap();
    await expect(page.getByTestId('mobile-pages-spread-after')).toBeDisabled();
    // The last page is blank, so there is still room for a page before it.
    await expect(page.getByTestId('mobile-pages-page-before')).toBeEnabled();
  });
});
