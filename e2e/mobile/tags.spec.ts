import { expect, longPress, makePage, test } from './fixtures';

test('photos are tagged and filtered on a phone', async ({ mobilePage: page }) => {
  await makePage(page, [1], 'one-image-full-bleed');
  await page.getByTestId('mobile-tool-photos').tap();
  const photos = page.getByTestId('mobile-photo');
  const chip = (name: string) => page.getByTestId('tag-chip').filter({ hasText: name });
  const count = await photos.count();
  const shown = page.getByTestId('photo-count');
  await expect(shown).toHaveText(`Showing all ${count}`);
  await page.screenshot({ path: test.info().outputPath('phone-all.png') });
  // From the tags, because the sheet may still be moving.
  const getTop = () => page.evaluate(() => {
    const getY = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().y;
    return getY('mobile-photo') - getY('tag-bar');
  });
  const top = await getTop();
  // Used photos stay where they are.
  await expect(photos.nth(1)).toContainText('Used');
  await chip('Used').tap();
  await expect(photos).toHaveCount(count - 1);
  await expect(photos.filter({ hasText: 'Used' })).toHaveCount(0);
  await expect(shown).toContainText(`Showing ${count - 1} of ${count}`);
  expect(await getTop()).toBeCloseTo(top, 0);

  await photos.nth(0).tap();
  await photos.nth(3).tap();
  await page.getByTestId('edit-tags').tap();
  await page.getByTestId('new-tag-name').fill('Grandma');
  await page.getByTestId('add-tag').tap();
  await expect(page.getByTestId('tag-editor').getByRole('checkbox')).toBeChecked();
  await page.screenshot({ path: test.info().outputPath('phone-tag-editor.png') });
  await page.getByTestId('mobile-tag-sheet-close').tap();
  await expect(page.getByTestId('mobile-make-page')).toHaveText('Make page');

  await longPress(page, chip('Grandma'), () => expect(chip('Grandma')).toHaveAttribute('data-state', 'only'));
  await expect(photos).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('phone-only.png') });
  await chip('Grandma').tap();
  await expect(photos).toHaveCount(count - 1);

  // Hidden photos are not put on the page.
  await photos.nth(0).tap();
  await photos.nth(1).tap();
  await chip('Grandma').tap();
  await expect(page.getByTestId('mobile-make-page')).toHaveText('Make page (1)');
  await expect(shown).toContainText(`Showing ${count - 3} of ${count}`);
  await expect(page.getByTestId('mobile-photo-order')).toHaveText('1');
  await page.screenshot({ path: test.info().outputPath('phone-tags.png') });
  await page.getByTestId('tag-show-all').tap();
  await expect(page.getByTestId('mobile-make-page')).toHaveText('Make page (2)');
});
