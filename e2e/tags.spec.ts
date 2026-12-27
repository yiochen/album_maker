import type { Locator, Page } from 'playwright/test';
import { dragFirstPoolImageToCanvas, expect, importDummyImages, multiSelectPoolImages, openImagePool, test } from './fixtures';

const photos = (page: Page): Locator => page.getByTestId('pool-image');
const chip = (page: Page, name: string): Locator => page.getByTestId('tag-chip').filter({ hasText: name });
const editor = (page: Page): Locator => page.getByTestId('tag-editor');

async function tagSelected(page: Page, name: string): Promise<void> {
  await page.getByTestId('edit-tags').click();
  await page.getByTestId('new-tag-name').fill(name);
  await page.getByTestId('add-tag').click();
  await expect(editor(page).getByRole('checkbox', { name })).toBeChecked();
  await page.getByTestId('modal-close').click();
}

test('switching off "Used" hides used photos', async ({ appPage: page }) => {
  await importDummyImages(page);
  const count = await photos(page).count();
  // There are no videos, so there is nothing to tell apart.
  await expect(page.getByTestId('tag-chip')).toHaveText(['Used']);
  await chip(page, 'Used').click();
  await expect(photos(page)).toHaveCount(count);
  await expect(page.getByTestId('photo-count')).toHaveText(`Showing all ${count}`);

  await dragFirstPoolImageToCanvas(page);
  await expect(photos(page)).toHaveCount(count - 1);
  await expect(page.getByTestId('photo-count')).toContainText(`Showing ${count - 1} of ${count}`);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(photos(page)).toHaveCount(count);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(photos(page)).toHaveCount(count - 1);
  await page.getByTestId('tag-show-all').click();
  await expect(photos(page)).toHaveCount(count);
  await expect(chip(page, 'Used')).toHaveAttribute('data-state', 'on');
});

test('tags are made, put on photos, and filter them', async ({ appPage: page }) => {
  await importDummyImages(page);
  const count = await photos(page).count();
  await multiSelectPoolImages(page, [0, 1], 'Control');
  await tagSelected(page, 'Grandma');
  // Ready for the next ones.
  await expect(page.locator('[data-testid="pool-image"][data-selected="true"]')).toHaveCount(0);
  await multiSelectPoolImages(page, [1, 2], 'Control');
  await tagSelected(page, 'Beach');

  // Any tag that is off hides a photo.
  await chip(page, 'Beach').click();
  await expect(photos(page)).toHaveCount(count - 2);
  await chip(page, 'Grandma').click();
  await expect(photos(page)).toHaveCount(count - 3);
  await expect(page.getByTestId('photo-count')).toContainText(`Showing ${count - 3} of ${count}`);

  await page.getByTestId('tag-show-all').click();
  await chip(page, 'Grandma').dblclick();
  await expect(chip(page, 'Grandma')).toHaveText('Only Grandma');
  await expect(photos(page)).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('desktop-tags.png') });
  await chip(page, 'Beach').click();
  await expect(photos(page)).toHaveCount(1);

  // This device remembers it.
  await page.waitForTimeout(1500);
  await page.reload();
  await openImagePool(page);
  await expect(photos(page)).toHaveCount(1);
  await chip(page, 'Grandma').click();
  await expect(photos(page)).toHaveCount(count - 2);
});

test('hiding selected photos takes them out of the selection', async ({ appPage: page }) => {
  await importDummyImages(page);
  await multiSelectPoolImages(page, [0]);
  await tagSelected(page, 'Grandma');
  await multiSelectPoolImages(page, [0, 1], 'Control');
  await expect(page.getByTestId('edit-tags')).toHaveText('＋ Tag (2)');
  await chip(page, 'Grandma').click();
  await expect(page.getByTestId('edit-tags')).toHaveText('＋ Tag (1)');
});

test('tags can be renamed and deleted, and importing again keeps them', async ({ appPage: page }) => {
  await importDummyImages(page);
  const count = await photos(page).count();
  await multiSelectPoolImages(page, [0, 1], 'Control');
  await tagSelected(page, 'Grandma');
  await importDummyImages(page);
  await chip(page, 'Grandma').dblclick();
  await expect(photos(page)).toHaveCount(2);

  await page.getByTestId('edit-tags').click();
  const name = page.getByTestId('new-tag-name');
  for (const taken of ['used', ' grandma ']) {
    await name.fill(taken);
    await page.getByTestId('add-tag').click();
    await expect(editor(page).getByRole('alert')).toBeVisible();
  }
  await page.getByTestId('rename-tag').click();
  await page.getByTestId('rename-tag-name').fill('Granny');
  await page.getByTestId('save-tag').click();
  await expect(chip(page, 'Only Granny')).toHaveCount(1);
  await expect(photos(page)).toHaveCount(2);
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByTestId('delete-tag').click();
  await expect(page.getByTestId('tag-chip')).toHaveText(['Used']);
  await expect(photos(page)).toHaveCount(count);
});
