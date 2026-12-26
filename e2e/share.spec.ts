import { expect, test } from './fixtures';

test('without a server there is nothing to share, and links say so', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('toolbar')).toBeVisible();
  await expect(page.getByTestId('share-album-button')).toHaveCount(0);

  await page.goto('/share#abc');
  await expect(page.getByTestId('shared-message')).toContainText('can’t be loaded right now');
});
