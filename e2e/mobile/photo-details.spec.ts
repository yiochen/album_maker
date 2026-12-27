import { expect, longPress, makePage, test } from './fixtures';

test('holding a photo shows it large with its details, and the picker stays as it is', async ({ mobilePage: page }) => {
  await makePage(page, [1], 'one-image-full-bleed');
  await page.getByTestId('mobile-tool-photos').tap();
  const photos = page.getByTestId('mobile-photo');
  const details = page.getByTestId('photo-details');
  const makePageButton = page.getByTestId('mobile-make-page');
  await photos.nth(0).tap();
  const scroller = page.getByTestId('mobile-photo-sheet').locator('.m-sheet-body');
  await scroller.evaluate((element) => {
    element.scrollTop = 200;
  });

  const held = photos.nth(7);
  await longPress(page, held, () => expect(details).toBeVisible());
  // Lifting the finger neither picks the photo nor closes the sheet.
  await expect(details).toContainText((await held.getAttribute('aria-label'))!);
  await expect(details).toContainText('Sharp up to');
  await expect(details).toContainText('No page yet');
  await page.waitForTimeout(500);
  await page.screenshot({ path: test.info().outputPath('phone-details.png') });
  await expect(makePageButton).toHaveText('Make page (1)');

  await page.getByTestId('mobile-photo-details-close').tap();
  await expect(details).toHaveCount(0);
  await expect(page.getByTestId('mobile-photo-sheet')).toBeVisible();
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(200);
  await held.tap();
  await expect(makePageButton).toHaveText('Make page (2)');

  await longPress(page, held, () => expect(details).toBeVisible());
  await page.keyboard.press('Escape'); // Same as Back on Android.
  await expect(details).toHaveCount(0);
  await expect(page.getByTestId('mobile-photo-sheet')).toBeVisible();
});
