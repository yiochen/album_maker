import type { Page } from 'playwright/test';
import { addText, elementLocator, expect, getElements, makePage, openSpread, reloadAfterSave, test } from './fixtures';

const openSizes = async (page: Page) => {
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-album-info').tap();
};
/** Looks it up in the menu. */
const expectSize = async (page: Page, size: string) => {
  await page.getByTestId('mobile-menu').tap();
  await expect(page.getByTestId('mobile-album-info')).toContainText(size);
  await page.getByTestId('mobile-menu-sheet-close').tap();
  await expect(page.getByTestId('mobile-menu-sheet')).toHaveCount(0);
};
const sheet = (page: Page) => page.getByTestId('mobile-page-size-sheet');
const apply = (page: Page) => page.getByTestId('mobile-page-size-apply');

/** Width / height of the whole spread on the storyboard. */
const cardRatio = async (page: Page) => {
  const box = (await page.getByTestId('mobile-spread-open').first().boundingBox())!;
  return box.width / box.height;
};

test.describe('Mobile page size', () => {
  test('changes to a landscape size as one undo step, and saves it', async ({ mobilePage: page }) => {
    await openSizes(page);
    await expect(page.getByTestId('mobile-page-size-8x10')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mobile-page-landscape').tap();
    await page.getByTestId('mobile-page-size-11x14').tap();
    await apply(page).tap();
    await expect(sheet(page)).toHaveCount(0);
    await expectSize(page, '14 × 11 inch');
    expect(await cardRatio(page)).toBeCloseTo(28 / 11, 1);

    await page.getByTestId('mobile-undo').tap();
    await expectSize(page, '8 × 10 inch');
    await expect(page.getByTestId('mobile-undo')).toBeDisabled();
    await page.getByTestId('mobile-redo').tap();
    await reloadAfterSave(page, '"pageWidth":14');
    await expectSize(page, '14 × 11 inch');
  });

  test('takes a custom size within the limits', async ({ mobilePage: page }) => {
    await openSizes(page);
    await page.getByTestId('mobile-page-width').fill('9.5');
    await page.getByTestId('mobile-page-height').fill('99');
    // Straight from the field, without leaving it first.
    await apply(page).tap();
    await expectSize(page, '9.5 × 24 inch');
  });

  test('a square remembers the orientation, and Cancel changes nothing', async ({ mobilePage: page }) => {
    await openSizes(page);
    await page.getByTestId('mobile-page-landscape').tap();
    await page.getByTestId('mobile-page-size-8x8').tap();
    await expect(page.getByTestId('mobile-page-portrait')).toBeDisabled();
    await page.getByTestId('mobile-page-size-8x10').tap();
    await expect(apply(page)).toHaveText('Use 10 × 8 inch');
    await page.getByTestId('mobile-page-size-sheet-close').tap();
    await expectSize(page, '8 × 10 inch');
    await expect(page.getByTestId('mobile-undo')).toBeDisabled();
  });

  test('keeps the photos on a page', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const before = await getElements(page, 'image');
    await page.getByTestId('mobile-back').tap();
    await openSizes(page);
    await page.getByTestId('mobile-page-size-10x10').tap();
    await apply(page).tap();
    await expectSize(page, '10 × 10 inch');
    await page.getByTestId('mobile-spread-open').first().tap();
    await expect(page.getByTestId('mobile-element')).toHaveCount(2);
    expect(await getElements(page, 'image')).toEqual(before);
    const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
    expect(paper.width / paper.height).toBeCloseTo(1, 1);
  });

  test('text gets the room it needs on a smaller page, and undo restores its box', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'A longer caption for our summer trip to the lake');
    // Share of the page height, which does not depend on the page size or zoom.
    const readHeight = async () => {
      const box = (await elementLocator(page, id).boundingBox())!;
      return box.height / (await page.getByTestId('mobile-page-left').boundingBox())!.height;
    };
    const before = await readHeight();
    await page.getByTestId('mobile-back').tap();
    await openSizes(page);
    await page.getByTestId('mobile-page-landscape').tap();
    await page.getByTestId('mobile-page-size-5x7').tap();
    await apply(page).tap();
    await expectSize(page, '7 × 5 inch');

    await page.getByTestId('mobile-spread-open').first().tap();
    // The page is half as tall, and at least as many lines have to fit.
    await expect.poll(readHeight).toBeGreaterThan(before * 1.9);
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', 'A longer caption for our summer trip to the lake');
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(readHeight).toBeCloseTo(before, 2);
  });
});
