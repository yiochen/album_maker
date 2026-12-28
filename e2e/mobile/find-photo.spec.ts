import type { Page } from 'playwright/test';
import { expect, getAssetIds, getElements, makePage, tapElement, test } from './fixtures';

const photos = (page: Page) => page.getByTestId('mobile-photo');
const located = (page: Page) => page.locator('[data-testid="mobile-photo"][aria-current="true"]');
const names = (page: Page) => photos(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));

/** How far the photo's middle is from the middle of the list, in pixels. */
const getOffset = (page: Page) => located(page).evaluate((node) => {
  const middle = (element: Element) => {
    const { top, height } = element.getBoundingClientRect();
    return top + height / 2;
  };
  return Math.abs(middle(node) - middle(node.closest('.m-sheet-body')!));
});

async function findPhoto(page: Page): Promise<void> {
  const [photo] = await getElements(page, 'image');
  // It stays selected when the sheet closes, and another tap would deselect it.
  if (await page.getByTestId('mobile-pill').count() === 0) await tapElement(page, photo.id);
  await page.getByTestId('mobile-action-find').tap();
  await expect(page.getByTestId('mobile-photo-sheet')).toBeVisible();
}

test('a photo of a page is found among all photos, and the filter and order come back', async ({ mobilePage: page }) => {
  await makePage(page, [20], 'one-image-full-bleed');
  await page.getByTestId('mobile-tool-photos').tap();
  const all = await names(page);
  await page.getByTestId('photo-order').selectOption('imported');
  await page.getByTestId('tag-chip').filter({ hasText: 'Used' }).tap();
  await expect(photos(page)).toHaveCount(all.length - 1);
  await page.getByTestId('mobile-photo-sheet-close').tap();

  await findPhoto(page);
  await expect(photos(page)).toHaveCount(all.length);
  await expect(page.getByTestId('photo-order')).toHaveValue('oldest');
  expect(await names(page)).toEqual(all);
  await expect(located(page)).toHaveCount(1);
  await expect(located(page)).toHaveAttribute('aria-label', all[20]!);
  await expect(located(page)).toContainText('Used');
  expect(await getOffset(page)).toBeLessThan(3);
  await page.waitForTimeout(500);
  await page.screenshot({ path: test.info().outputPath('phone-find.png') });

  await page.getByTestId('stop-locating').tap();
  await expect(photos(page)).toHaveCount(all.length - 1);
  await expect(page.getByTestId('photo-order')).toHaveValue('imported');
  await page.getByTestId('mobile-photo-sheet-close').tap();

  // Closing the sheet is enough, too.
  await findPhoto(page);
  await expect(photos(page)).toHaveCount(all.length);
  await page.getByTestId('mobile-photo-sheet-close').tap();
  await page.getByTestId('mobile-tool-photos').tap();
  await expect(photos(page)).toHaveCount(all.length - 1);
  await expect(located(page)).toHaveCount(0);
});

test('a found photo is replaced by its neighbour', async ({ mobilePage: page }) => {
  await makePage(page, [20], 'one-image-full-bleed');
  const [before] = await getAssetIds(page);
  await findPhoto(page);
  const replace = page.getByTestId('mobile-replace-located');
  await expect(replace).toBeDisabled();
  await located(page).tap();
  await expect(replace).toBeDisabled();
  await located(page).tap();
  await photos(page).nth(21).tap();
  await replace.tap();
  await expect(page.getByTestId('mobile-photo-sheet')).toHaveCount(0);
  await expect.poll(async () => (await getAssetIds(page))[0]).not.toBe(before);
  expect(await getAssetIds(page)).toHaveLength(1);

  await findPhoto(page);
  await expect(photos(page).nth(21)).toHaveAttribute('aria-current', 'true');
});

test('all actions of a photo fit on a narrow phone', async ({ mobilePage: page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await makePage(page, [1], 'one-image-full-bleed');
  const [photo] = await getElements(page, 'image');
  await tapElement(page, photo.id);
  const box = (await page.getByTestId('mobile-pill').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await page.screenshot({ path: test.info().outputPath('phone-pill.png') });
});
