import { expect, longPress, openSpread, reloadAfterSave, test } from './fixtures';
import type { Page } from 'playwright/test';

const cards = (page: Page) => page.getByTestId('mobile-spread-card');

const spreadIds = (page: Page) =>
  cards(page).evaluateAll((elements) => elements.map((element) => (element as HTMLElement).dataset.spreadId));

async function runAction(page: Page, index: number, action: string): Promise<void> {
  await page.getByTestId('mobile-spread-actions').nth(index).tap();
  await page.getByTestId(`mobile-spread-action-${action}`).tap();
  await expect(page.getByTestId('mobile-spread-action-sheet')).toHaveCount(0);
}

test.describe('Mobile storyboard', () => {
  test('opens on phones instead of the desktop editor', async ({ mobilePage: page }) => {
    await expect(page).toHaveURL(/\/m$/);
    await expect(page.getByTestId('album-editor')).toHaveCount(0);
  });

  test('the layout can be forced for the rest of the tab', async ({ page }) => {
    await page.goto('/?layout=desktop');
    await expect(page.getByTestId('album-editor')).toBeVisible();
    await page.goto('/m');
    await expect(page.getByTestId('album-editor')).toBeVisible();
    await page.goto('/?layout=auto');
    await expect(page.getByTestId('mobile-storyboard')).toBeVisible();
  });

  test('long press opens the spread actions without opening the spread', async ({ mobilePage: page }) => {
    const sheet = page.getByTestId('mobile-spread-action-sheet');
    await longPress(page, page.getByTestId('mobile-spread-open').first(), () => expect(sheet).toBeVisible());
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('mobile-spread-view')).toHaveCount(0);

    await page.getByTestId('mobile-spread-action-sheet-backdrop').tap({ position: { x: 20, y: 20 } });
    await expect(sheet).toHaveCount(0);
  });

  test('inserts, duplicates, moves and deletes spreads, with undo', async ({ mobilePage: page }) => {
    while (await cards(page).count() < 2) await page.getByTestId('mobile-new-spread').tap();
    const [first, second, ...rest] = await spreadIds(page);

    await runAction(page, 0, 'insert');
    await expect(cards(page)).toHaveCount(rest.length + 3);
    const inserted = (await spreadIds(page))[1];
    expect(await spreadIds(page)).toEqual([first, inserted, second, ...rest]);

    await runAction(page, 0, 'move-later');
    await expect.poll(() => spreadIds(page)).toEqual([inserted, first, second, ...rest]);
    await runAction(page, 1, 'move-earlier');
    await expect.poll(() => spreadIds(page)).toEqual([first, inserted, second, ...rest]);

    await runAction(page, 0, 'duplicate');
    await expect(cards(page)).toHaveCount(rest.length + 4);
    expect((await spreadIds(page))[2]).toBe(inserted);

    await runAction(page, 1, 'delete');
    await expect.poll(() => spreadIds(page)).toEqual([first, inserted, second, ...rest]);
    await page.getByTestId('mobile-toast-action').tap();
    await expect(cards(page)).toHaveCount(rest.length + 4);
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => spreadIds(page)).toEqual([first, inserted, second, ...rest]);
  });

  test('changes survive a reload', async ({ mobilePage: page }) => {
    const before = await cards(page).count();
    await page.getByTestId('mobile-new-spread').tap();
    await expect(cards(page)).toHaveCount(before + 1);
    const ids = await spreadIds(page);
    await reloadAfterSave(page, ids.at(-1)!);
    await expect.poll(() => spreadIds(page)).toEqual(ids);
  });

  test('stops adding spreads at the page limit', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-menu').tap();
    await page.getByTestId('mobile-page-limit').tap();
    await page.getByTestId('mobile-page-limit-40').tap();
    await expect(page.getByTestId('mobile-page-limit-sheet')).toHaveCount(0);
    const newSpread = page.getByTestId('mobile-new-spread');
    while (await cards(page).count() < 20) await newSpread.tap();
    await expect(newSpread).toContainText('Page limit reached');
    await page.getByTestId('mobile-spread-actions').first().tap();
    await expect(page.getByTestId('mobile-spread-action-duplicate')).toBeDisabled();
    await expect(page.getByTestId('mobile-spread-action-insert')).toBeDisabled();
  });

  test('a spread can be reopened from its address', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.reload();
    await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
    await page.goto('/m/spread/does-not-exist');
    await expect(page.getByTestId('mobile-storyboard')).toBeVisible();
  });
});
