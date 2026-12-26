import type { Page } from 'playwright/test';
import { expect, test } from './fixtures';

const nameInput = (page: Page) => page.getByTestId('album-name-input');
const row = (page: Page, name: string) => page.getByTestId('trash-album').filter({ hasText: name });

/** Without an account, the trash is only on this device. */
test.describe('Mobile trash', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    await page.getByRole('button', { name: 'Open album list' }).tap();
    for (const name of ['First', 'Second', 'Third']) {
      await page.getByRole('button', { name: 'New', exact: true }).tap();
      await page.getByPlaceholder('Album name...').last().fill(name);
      await page.getByRole('button', { name: 'Create', exact: true }).tap();
      await expect(nameInput(page)).toHaveValue(name);
    }
    page.on('dialog', (dialog) => dialog.accept());
    for (const name of ['First', 'Second']) {
      await page.getByRole('button', { name: `Delete ${name}` }).tap();
      await expect(page.getByRole('button', { name: `Delete ${name}` })).toHaveCount(0);
    }
    await page.getByTestId('open-trash').tap();
  });

  test('restores an album, and deletes another forever', async ({ mobilePage: page }) => {
    await expect(page.getByTestId('trash-album')).toHaveCount(2);
    await expect(row(page, 'First')).toContainText('30 days left');
    await expect(row(page, 'First')).not.toContainText('only on this device');
    for (const button of [row(page, 'First').getByTestId('trash-restore'), row(page, 'First').getByTestId('trash-delete')]) {
      // Not `boundingBox()`: at a fractional position its height can be a tiny bit less than 44.
      expect(await button.evaluate((node) => (node as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    await row(page, 'First').getByTestId('trash-restore').tap();
    await expect(page.getByTestId('trash-message')).toContainText('“First” is back');
    await row(page, 'Second').getByTestId('trash-delete').tap();
    await expect(page.getByTestId('trash-dialog')).toContainText('The trash is empty.');
    await page.getByTestId('modal-close').tap();
    await page.getByTestId('album-list-item').filter({ hasText: 'First' }).tap();
    await expect(nameInput(page)).toHaveValue('First');
  });

  test('albums leave the trash after 30 days', async ({ mobilePage: page }) => {
    await expect(row(page, 'First')).toBeVisible();
    await page.evaluate(async () => {
      const path = '/src/db/index.ts';
      const { db } = await import(/* @vite-ignore */ path);
      const first = await db.trash.where('id').above('').filter((record: { name: string }) => record.name === 'First').first();
      await db.trash.update(first.id, { deletedAt: Date.now() - 31 * 24 * 60 * 60_000 });
    });
    await page.reload();
    await expect(nameInput(page)).toBeVisible();
    await page.getByRole('button', { name: 'Open album list' }).tap();
    await page.getByTestId('open-trash').tap();
    await expect(row(page, 'Second')).toBeVisible();
    await expect(row(page, 'First')).toHaveCount(0);
  });
});
