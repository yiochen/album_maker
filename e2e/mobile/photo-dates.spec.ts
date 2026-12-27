import sharp from 'sharp';
import { expect, reloadAfterSave, test } from './fixtures';

test('dates on photos can be turned on, and stay on', async ({ mobilePage: page }) => {
  const toggle = page.getByTestId('mobile-photo-dates');
  await page.getByTestId('mobile-menu').tap();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.tap();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('mobile-menu-sheet-close').tap();

  const buffer = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3a6ea5' } })
    .withExif({ IFD2: { DateTimeOriginal: '2026:07:04 23:30:00' } }).jpeg().toBuffer();
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.getByTestId('mobile-choose-source').tap();
  await page.getByTestId('mobile-file-input').setInputFiles([{ name: 'lake.jpg', mimeType: 'image/jpeg', buffer }]);
  await page.getByTestId('mobile-photo').first().tap();
  await page.getByTestId('mobile-make-page').tap();
  await page.locator('[data-testid^="mobile-suggestion-"]').first().tap();
  await expect(page.getByTestId('mobile-layout-suggestions')).toHaveCount(0);
  await expect(page.getByTestId('mobile-element').first()).toBeVisible();
  if (process.env.SHOT) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${process.env.SHOT}/dates-page.png` });
  }

  await reloadAfterSave(page, '"takenOn":"2026-07-04"');
  await page.goto('/');
  await page.getByTestId('mobile-menu').tap();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('mobile-photo-dates-hint')).toHaveCount(0);
  if (process.env.SHOT) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${process.env.SHOT}/dates-home.png` });
  }
});
