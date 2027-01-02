import type { Page } from 'playwright/test';
import sharp from 'sharp';
import { getDefaultSplit } from '../../src/services/pageArrangement';
import { addText, centerOf, elementLocator, expect, getAssetIds, getElements, longPress, makePage, openSpread, swipeStage, tapElement, test, touchDrag, waitUntilStill, withTouch } from './fixtures';

const pageTitle = (page: Page) => page.getByTestId('mobile-page-title');
const toast = (page: Page) => page.getByTestId('mobile-toast');
const undoInToast = (page: Page) => page.getByTestId('mobile-toast-action').tap();

/** The Asset IDs on every page of the album, from left to right. */
const getAlbumPages = (page: Page): Promise<string[][]> => page.evaluate(async () => {
  const storePath = '/src/states/albumStore.ts';
  const pagesPath = '/src/utils/albumPages.ts';
  const { album } = (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState();
  const { extractPages } = await import(/* @vite-ignore */ pagesPath);
  type Element = { type: string; box: { x1: number }; content: { assetId?: string } };
  return extractPages(album.spreads).map(({ elements }: { elements: Element[] }) => elements
    .filter(({ type, content }) => type === 'image' && content.assetId)
    .map(({ content }) => content.assetId));
});

async function openPagesTool(page: Page, tool: 'split' | 'swap'): Promise<void> {
  await page.getByTestId('mobile-tool-pages').tap();
  await page.getByTestId(`mobile-pages-${tool}`).tap();
  await waitUntilStill(page.getByTestId(`mobile-${tool}-sheet`));
}

/** Uploads photos taken on July 4 at these times, and leaves the photo sheet open. */
async function uploadPhotos(page: Page, times: string[]): Promise<void> {
  await page.getByTestId('mobile-tool-photos').tap();
  await page.getByTestId('mobile-choose-source').tap();
  await page.getByTestId('mobile-file-input').setInputFiles(await Promise.all(times.map(async (time, index) => ({
    name: `${time.replace(':', '')}.jpg`,
    mimeType: 'image/jpeg',
    buffer: await sharp({ create: { width: 1200, height: 900, channels: 3, background: `hsl(${index * 40}, 60%, 55%)` } })
      .withExif({ IFD2: { DateTimeOriginal: `2026:07:04 ${time}:00` } }).jpeg().toBuffer(),
  }))));
  await expect(page.getByTestId('mobile-photo')).toHaveCount(times.length);
}

const photo = (page: Page, time: string) => page.getByRole('button', { name: `${time.replace(':', '')}.jpg` });

async function makePageOf(page: Page, times: string[], layoutId: string): Promise<void> {
  for (const time of times) await photo(page, time).tap();
  await page.getByTestId('mobile-make-page').tap();
  await page.getByTestId(`mobile-suggestion-${layoutId}`).tap();
  await expect(page.getByTestId('mobile-layout-suggestions')).toHaveCount(0);
}

async function openDetails(page: Page, time: string): Promise<void> {
  await waitUntilStill(photo(page, time));
  await longPress(page, photo(page, time), () => expect(page.getByTestId('photo-details')).toBeVisible());
}

async function setSlider(page: Page, testId: string, value: number): Promise<void> {
  await page.getByTestId(testId).fill(String(value));
}

test('the default split uses all photos, and later pages keep their side', () => {
  expect(getDefaultSplit(2)).toEqual([1, 1]);
  expect(getDefaultSplit(4)).toEqual([1, 2, 1]);
  for (let count = 3; count <= 20; count++) {
    const split = getDefaultSplit(count);
    expect(split).toHaveLength(3);
    expect(split.reduce((sum, photos) => sum + photos)).toBe(count);
  }
});

test('a page is split into several, with the photos where the user drags them', async ({ mobilePage: page }) => {
  await makePage(page, [0, 1, 2, 3], 'four-image-grid');
  const before = await getAlbumPages(page);
  const [a, b, c, d] = before[0];
  const groups = page.getByTestId('mobile-split-group');
  const photoIn = (group: number, index: number) => groups.nth(group).getByTestId('mobile-split-photo').nth(index);
  const getPages = async () => (await getAlbumPages(page)).slice(0, 3).map((ids) => ids.sort());

  await openPagesTool(page, 'split');
  await expect(groups).toHaveCount(4);
  await expect(groups.nth(3)).toContainText('Drop photos here');
  await page.getByTestId('mobile-split-apply').tap();
  await expect(toast(page)).toContainText('Page 1 split into 3');
  await expect(pageTitle(page)).toHaveText('Left page · p1');
  await expect.poll(getPages).toEqual([[a], [b, c].sort(), [d]]);
  await undoInToast(page);
  await expect.poll(() => getAlbumPages(page)).toEqual(before);

  await openPagesTool(page, 'split');
  // The only photo of the first page to the last one. The empty page is left out.
  const from = await centerOf(photoIn(0, 0));
  const to = await centerOf(groups.nth(3));
  await withTouch(page, async (touch) => {
    await touch.start([from]);
    for (let step = 1; step <= 6; step++) await touch.move([{ x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6 }]);
    await expect(groups.nth(3)).toHaveClass(/target/);
    await page.screenshot({ path: test.info().outputPath('phone-split.png') });
    await touch.end();
  });
  await expect(groups.nth(0)).toContainText('Not used');
  await expect(groups.nth(1)).toContainText('Page 1');
  await expect(groups.nth(3)).toContainText('Page 3');

  // Dropped outside of the pages, a photo goes back.
  await touchDrag(page, await centerOf(photoIn(1, 0)), { x: 200, y: 60 });
  await expect(groups.nth(1).getByTestId('mobile-split-photo')).toHaveCount(2);
  await touchDrag(page, await centerOf(photoIn(1, 0)), await centerOf(groups.nth(2)));
  await expect(page.getByTestId('mobile-split-apply')).toHaveText('Split into 3 pages');
  await page.getByTestId('mobile-split-apply').tap();
  await expect.poll(getPages).toEqual([[c], [b, d].sort(), [a]]);
});

test('a split needs two pages', async ({ mobilePage: page }) => {
  await makePage(page, [0, 1], 'two-image-stacked');
  await openPagesTool(page, 'split');
  const groups = page.getByTestId('mobile-split-group');
  await touchDrag(page, await centerOf(groups.nth(1).getByTestId('mobile-split-photo')), await centerOf(groups.nth(0)));
  await expect(groups.nth(0).getByTestId('mobile-split-photo')).toHaveCount(2);
  await expect(page.getByTestId('mobile-split-apply')).toBeDisabled();
});

test('a page with one photo cannot be split', async ({ mobilePage: page }) => {
  await makePage(page, [0], 'one-image-full-bleed');
  await page.getByTestId('mobile-tool-pages').tap();
  await expect(page.getByTestId('mobile-pages-split')).toBeDisabled();
});

test('pages and spreads trade places', async ({ mobilePage: page }) => {
  while (await page.getByTestId('mobile-spread-card').count() < 2) await page.getByTestId('mobile-new-spread').tap();
  await makePage(page, [0], 'one-image-full-bleed');
  const [[a]] = await getAlbumPages(page);
  await openPagesTool(page, 'swap');
  await expect(page.getByTestId('mobile-swap-page-1')).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('phone-swap.png') });
  await page.getByTestId('mobile-swap-page-4').tap();
  await expect(toast(page)).toContainText('Pages 1 and 4 swapped');
  await expect(pageTitle(page)).toHaveText('Right page · p4');
  await expect.poll(async () => (await getAlbumPages(page)).slice(0, 4)).toEqual([[], [], [], [a]]);

  // The two pages of one spread.
  await openPagesTool(page, 'swap');
  await page.getByTestId('mobile-swap-page-3').tap();
  await expect.poll(async () => (await getAlbumPages(page)).slice(0, 4)).toEqual([[], [], [a], []]);

  await openPagesTool(page, 'swap');
  await page.getByTestId('mobile-swap-by-spread').tap();
  await page.getByTestId('mobile-swap-spread-1').tap();
  await expect(toast(page)).toContainText('Spreads 2 and 1 swapped');
  await expect(pageTitle(page)).toHaveText('Left page · p1');
  await expect.poll(async () => (await getAlbumPages(page)).slice(0, 4)).toEqual([[a], [], [], []]);
  await undoInToast(page);
  await expect(pageTitle(page)).toHaveText('Left page · p3');

  await page.getByTestId('mobile-back').tap();
  await page.getByTestId('mobile-spread-actions').nth(1).tap();
  await page.getByTestId('mobile-spread-action-swap').tap();
  await page.getByTestId('mobile-swap-spread-1').tap();
  await expect.poll(async () => (await getAlbumPages(page)).slice(0, 4)).toEqual([[a], [], [], []]);
});

test.describe('with photos that have a date', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await uploadPhotos(page, ['10:00', '10:10', '10:20', '15:00', '15:05', '15:10']);
    await makePageOf(page, ['10:00', '10:20'], 'two-image-stacked');
  });

  test('the details of a used photo lead to its page', async ({ mobilePage: page }) => {
    const [[first]] = await getAlbumPages(page);
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-spread-after').tap();
    await expect(pageTitle(page)).toHaveText('Left page · p3');
    await page.getByTestId('mobile-tool-photos').tap();
    await openDetails(page, '10:00');
    await page.getByTestId('photo-details-page').tap();
    await expect(page.getByTestId('mobile-photo-sheet')).toHaveCount(0);
    await expect(pageTitle(page)).toHaveText('Left page · p1');
    // It is selected.
    await expect(page.getByTestId('mobile-pill')).toBeVisible();
    await page.getByTestId('mobile-action-remove').tap();
    await expect.poll(async () => (await getAlbumPages(page))[0]).not.toContain(first);
  });

  test('an unused photo finds its place among those taken before and after it', async ({ mobilePage: page }) => {
    const [[first, last]] = await getAlbumPages(page);
    const count = (await getAlbumPages(page)).length;
    await page.getByTestId('mobile-pages-sheet').waitFor({ state: 'detached' });
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-spread-after').tap();
    await page.getByTestId('mobile-tool-photos').tap();
    await makePageOf(page, ['15:00'], 'one-image-full-bleed');
    await expect(pageTitle(page)).toHaveText('Left page · p3');
    const [afternoon] = (await getAlbumPages(page))[2];

    const findPlace = async (time: string) => {
      await page.getByTestId('mobile-tool-photos').tap();
      await openDetails(page, time);
      await page.getByTestId('mobile-find-place').tap();
      await waitUntilStill(page.getByTestId('mobile-place-sheet'));
    };
    await findPlace('10:10');
    const names = await page.getByTestId('mobile-neighbor').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
    expect(names).toEqual(['1000.jpg, page 1', '1010.jpg', '1020.jpg, page 1', '1500.jpg, page 3', '1505.jpg', '1510.jpg']);
    await expect(page.getByTestId('mobile-place-page-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mobile-place-page-1')).toContainText('10 minutes');
    await expect(page.getByTestId('mobile-place-page-3')).toContainText('5 hours later');
    await page.screenshot({ path: test.info().outputPath('phone-place.png') });
    await page.getByTestId('mobile-place-page').tap();
    await expect(toast(page)).toContainText('Photo added to page 1');
    await expect(pageTitle(page)).toHaveText('Left page · p1');
    await expect.poll(async () => (await getAlbumPages(page))[0]).toHaveLength(3);
    expect((await getAlbumPages(page))[0]).toEqual(expect.arrayContaining([first, last]));
    await undoInToast(page);
    await expect.poll(async () => (await getAlbumPages(page))[0]).toEqual([first, last]);
    await expect(pageTitle(page)).toHaveText('Left page · p3');

    await findPlace('10:10');
    await page.getByTestId('mobile-place-page-after').tap();
    await expect(toast(page)).toContainText('Photo added on new page 2');
    await expect(pageTitle(page)).toHaveText('Right page · p2');
    await expect.poll(async () => (await getAlbumPages(page))[1]).toHaveLength(1);
    await undoInToast(page);

    await findPlace('15:05');
    await page.getByTestId('mobile-place-spread-before').tap();
    await expect(toast(page)).toContainText('Photo added on a new spread');
    await expect(pageTitle(page)).toHaveText('Left page · p3');
    const pages = await getAlbumPages(page);
    expect(pages[2]).toHaveLength(1);
    expect(pages[3]).toEqual([]);
    expect(pages[4]).toEqual([afternoon]);
    expect(pages.length).toBeGreaterThan(count);

    await findPlace('15:10');
    await page.getByTestId('mobile-neighbor').filter({ hasText: 'p1' }).first().tap();
    await page.getByTestId('mobile-place-open').tap();
    await expect(pageTitle(page)).toHaveText('Left page · p1');
  });
});

test('text gets another width and keeps its letters', async ({ mobilePage: page }) => {
  await openSpread(page, 0);
  const id = await addText(page, 'A longer line about the summer by the lake');
  const before = (await elementLocator(page, id).boundingBox())!;
  await page.getByTestId('mobile-action-edit').tap();
  const size = await page.getByTestId('mobile-text-size').inputValue();
  await page.screenshot({ path: test.info().outputPath('phone-text-keyboard.png') });
  await setSlider(page, 'mobile-text-width', 40);
  expect(await page.getByTestId('mobile-text-size').inputValue()).toBe(size);
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath('phone-text-width.png') });
  await page.getByTestId('mobile-text-sheet-close').tap();
  await expect(page.getByTestId('mobile-pill')).toBeVisible();
  await waitUntilStill(elementLocator(page, id));
  const narrow = (await elementLocator(page, id).boundingBox())!;
  expect(narrow.width).toBeCloseTo(before.width / 2, -1);
  expect(narrow.height).toBeGreaterThan(before.height * 1.4);
  // New text is centered, so its middle stays.
  expect(narrow.x + narrow.width / 2).toBeCloseTo(before.x + before.width / 2, -1);
  await page.getByTestId('mobile-undo').tap();
  await expect.poll(async () => Math.round((await elementLocator(page, id).boundingBox())!.width)).toBe(Math.round(before.width));
});

test('a photo gets another width and height, inside its page', async ({ mobilePage: page }) => {
  await makePage(page, [0], 'one-image-full-bleed');
  const [{ id }] = await getElements(page, 'image');
  await tapElement(page, id);
  await page.getByTestId('mobile-action-style').tap();
  await setSlider(page, 'mobile-photo-width', 50);
  await setSlider(page, 'mobile-photo-height', 30);
  await expect(page.getByTestId('mobile-style-sheet')).toContainText('50%');
  await waitUntilStill(elementLocator(page, id));
  await page.screenshot({ path: test.info().outputPath('phone-photo-size.png') });
  const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
  const frame = (await elementLocator(page, id).boundingBox())!;
  expect(frame.width / paper.width).toBeCloseTo(0.5, 1);
  expect(frame.height / paper.height).toBeCloseTo(0.3, 1);
  expect(frame.x + frame.width / 2).toBeCloseTo(paper.x + paper.width / 2, 0);
  await setSlider(page, 'mobile-photo-width', 100);
  await expect.poll(async () => Math.round((await elementLocator(page, id).boundingBox())!.x - paper.x)).toBe(0);
  expect(await getAssetIds(page)).toHaveLength(1);
});

test('a whole landscape photo is among the first layouts', async ({ mobilePage: page }) => {
  await makePage(page, [0], 'one-image-landscape');
  const [{ id }] = await getElements(page, 'image');
  await waitUntilStill(elementLocator(page, id));
  const { width, height } = (await elementLocator(page, id).boundingBox())!;
  expect(width / height).toBeCloseTo(4 / 3, 1);
  await page.getByTestId('mobile-tool-layout').tap();
  await waitUntilStill(page.getByTestId('mobile-layout-sheet'));
  await page.screenshot({ path: test.info().outputPath('phone-landscape.png') });
});

test('a selected photo is dragged to another place and lines up with the page', async ({ mobilePage: page }) => {
  await makePage(page, [0], 'one-image-landscape');
  const [{ id }] = await getElements(page, 'image');
  const box = async () => (await elementLocator(page, id).boundingBox())!;
  await tapElement(page, id);
  const before = await box();
  const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
  const from = await centerOf(elementLocator(page, id));
  const guideX = page.getByTestId('mobile-snap-x');
  const guideY = page.getByTestId('mobile-snap-y');
  await withTouch(page, async (touch) => {
    await touch.start([from]);
    await touch.move([{ x: from.x + 5, y: from.y - 40 }]);
    // Almost in the middle still counts as the middle.
    await touch.move([{ x: from.x + 4, y: from.y - 60 }]);
    await expect(guideX).toHaveCount(1);
    await expect(guideY).toHaveCount(0);
    // Almost at the top edge.
    await touch.move([{ x: from.x + 4, y: from.y - (before.y - paper.y) + 4 }]);
    await expect(guideY).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('phone-move.png') });
    await touch.end();
  });
  await expect(guideX).toHaveCount(0);
  await expect.poll(async () => Math.round((await box()).y - paper.y)).toBe(0);
  expect((await box()).x).toBeCloseTo(before.x, 0);
  expect((await box()).width).toBeCloseTo(before.width, 0);
  await expect(page.getByTestId('mobile-pill')).toBeVisible();
  await page.getByTestId('mobile-undo').tap();
  await expect.poll(async () => Math.round((await box()).y)).toBe(Math.round(before.y));
});

test('swiping on a photo that fills the page, or is not selected, turns the page', async ({ mobilePage: page }) => {
  await makePage(page, [0], 'one-image-full-bleed');
  const [{ id }] = await getElements(page, 'image');
  await tapElement(page, id);
  await swipeStage(page, 'left');
  await expect(pageTitle(page)).toHaveText('Right page · p2');
  await swipeStage(page, 'right');
  await page.getByTestId('mobile-tool-layout').tap();
  await page.getByTestId('mobile-layout-one-image-landscape').tap();
  await page.getByTestId('mobile-layout-sheet-close').tap();
  await waitUntilStill(page.getByTestId('mobile-current-spread'));
  await swipeStage(page, 'left');
  await expect(pageTitle(page)).toHaveText('Right page · p2');
});
