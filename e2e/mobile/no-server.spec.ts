import { expect, test } from './fixtures';

test('without a server, the menu has nothing about accounts or sharing', async ({ mobilePage: page }) => {
  await page.getByTestId('mobile-menu').tap();
  await expect(page.getByTestId('mobile-export')).toBeVisible();
  await expect(page.getByTestId('mobile-share')).toHaveCount(0);
  await expect(page.getByTestId('mobile-account')).toHaveCount(0);
  await expect(page.getByTestId('sync-status')).toHaveCount(0);
});
