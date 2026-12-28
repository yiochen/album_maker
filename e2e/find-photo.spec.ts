import { dragWithPointerSteps, expect, getCanvasObjectCount, importDummyImages, openImagePool, openPropertiesTab, selectFirstCanvasObject, test } from './fixtures';

test('an image of a page is found among all images, and the filter comes back', async ({ appPage: page }) => {
  await importDummyImages(page);
  const photos = page.getByTestId('pool-image');
  const located = page.locator('[data-testid="pool-image"][aria-current="true"]');
  const count = await photos.count();
  const source = photos.nth(20);
  const name = (await source.locator('img').getAttribute('alt'))!;
  await source.scrollIntoViewIfNeeded();
  await dragWithPointerSteps(page, source, page.getByTestId('interaction-layer'));
  await expect.poll(() => getCanvasObjectCount(page)).toBe(1);
  await page.getByTestId('photo-order').selectOption('imported');
  await page.getByTestId('tag-chip').filter({ hasText: 'Used' }).click();
  await expect(photos).toHaveCount(count - 1);

  await selectFirstCanvasObject(page);
  await openPropertiesTab(page);
  await page.getByRole('button', { name: 'Find in images' }).click();
  await expect(photos).toHaveCount(count);
  await expect(located).toHaveCount(1);
  await expect(located.locator('img')).toHaveAttribute('alt', name);
  await expect(located).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('photo-order')).toHaveValue('oldest');
  await page.screenshot({ path: test.info().outputPath('desktop-find.png') });
  await page.getByTestId('photo-order').selectOption('imported');
  await expect(photos).toHaveCount(count);
  await expect(located).toBeInViewport({ ratio: 1 });

  await openPropertiesTab(page);
  await openImagePool(page);
  await expect(located).toHaveCount(0);
  await expect(photos).toHaveCount(count - 1);
});
