import { expect, test } from './fixtures';

test('without a server there is nothing to share, and links say so', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('toolbar')).toBeVisible();
  await expect(page.getByTestId('share-album-button')).toHaveCount(0);

  await page.goto('/share#abc');
  await expect(page.getByTestId('shared-message')).toContainText('can’t be loaded right now');
});

test('the editor shows a fold that can be clicked through', async ({ page }) => {
  await page.goto('/');
  const fold = page.getByTestId('book-fold');
  await expect(fold).toBeVisible();
  const box = (await fold.boundingBox())!;
  const isOnTop = await page.evaluate(([x, y]) => (
    document.elementFromPoint(x, y)?.getAttribute('data-testid') === 'book-fold'
  ), [box.x + box.width / 2, box.y + box.height / 2]);
  expect(isOnTop).toBe(false);
});
