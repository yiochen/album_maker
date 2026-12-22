import { expect, test } from './fixtures';

test('without a server, the storyboard has no account menu', async ({ mobilePage: page }) => {
  await expect(page.getByTestId('mobile-export')).toBeVisible();
  await expect(page.getByTestId('mobile-menu')).toHaveCount(0);
  await expect(page.getByTestId('sync-status')).toHaveCount(0);
});
