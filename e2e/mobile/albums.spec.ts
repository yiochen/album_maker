import type { Page } from 'playwright/test';
import { expect, reloadAfterSave, test } from './fixtures';

const items = (page: Page) => page.getByTestId('album-list-item');
const nameInput = (page: Page) => page.getByTestId('album-name-input');

async function createAlbum(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).tap();
  await page.getByPlaceholder('Album name...').last().fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).tap();
  await expect(nameInput(page)).toHaveValue(name);
}

test.describe('Mobile albums', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    await page.getByRole('button', { name: 'Open album list' }).tap();
    await createAlbum(page, 'First');
    await createAlbum(page, 'Second');
    await expect(items(page).filter({ hasText: 'Second' })).toBeVisible();
  });

  test('deletes another album after asking', async ({ mobilePage: page }) => {
    const remove = page.getByRole('button', { name: 'Delete First' });
    await expect(remove).toHaveCSS('opacity', '1');
    expect((await remove.boundingBox())!.width).toBeGreaterThanOrEqual(44);

    page.once('dialog', (dialog) => dialog.dismiss());
    await remove.tap();
    await expect(remove).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await remove.tap();
    await expect(remove).toHaveCount(0);
    await expect(nameInput(page)).toHaveValue('Second');
  });

  test('deleting the open album opens another, and the last one is replaced by a new one', async ({ mobilePage: page }) => {
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Delete Second' }).tap();
    await expect(nameInput(page)).toHaveValue('First');
    await expect(page.getByRole('button', { name: 'Delete Second' })).toHaveCount(0);

    // The dev server starts React twice, which leaves one or two empty albums.
    const others = page.getByRole('button', { name: 'Delete Untitled Album' });
    while (await others.count() > 0) {
      const count = await others.count();
      await others.first().tap();
      await expect(others).toHaveCount(count - 1);
    }
    await page.getByRole('button', { name: 'Delete First' }).tap();
    await expect(nameInput(page)).toHaveValue('Untitled Album');
    await expect(items(page)).toHaveCount(1);

    // Auto-save must not bring a deleted album back.
    await reloadAfterSave(page, 'Untitled Album');
    await page.getByRole('button', { name: 'Open album list' }).tap();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText('Untitled Album');
  });
});
