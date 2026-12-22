import { expect, openAlbumSettings, test } from './fixtures';

// `npm run test:e2e` clears the server variables, like production before docs/server-setup.md is done.
test('without a server, nothing about accounts is shown or requested', async ({ appPage: page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.reload();
  await openAlbumSettings(page);
  await expect(page.getByTestId('album-settings-panel')).toBeVisible();
  await expect(page.getByTestId('account-panel')).toHaveCount(0);
  await expect(page.getByTestId('sync-status')).toHaveCount(0);
  expect(requests.filter((url) => url.includes('supabase-js') || url.includes('/auth/v1/'))).toEqual([]);
});
