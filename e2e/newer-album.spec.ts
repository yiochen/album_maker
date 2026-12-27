import type { Page } from 'playwright/test';
import { expect, test } from './fixtures';

/** Changes a stored album behind the app's back, like a newer version of it in another tab. */
const changeStored = (page: Page, name: string, change: 'newer' | 'damaged') => page.evaluate(({ name, change }) => (
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('AlbumEditorDB-v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction('albums', 'readwrite');
      const store = transaction.objectStore('albums');
      const request = store.getAll();
      request.onsuccess = () => {
        for (const record of request.result as { name: string; data: string }[]) {
          if (record.name !== name) continue;
          const album = JSON.parse(record.data);
          if (change === 'newer') {
            album.settings.colorTheme = 'forest';
            album.spreads[0].elements.push({
              id: 'new', type: 'image', box: { x1: 0, y1: 0, x2: 0.5, y2: 1 }, layoutSlot: 'photo', frameShape: 'arch',
              content: { assetId: null, sourceId: 'placeholder', sourceImageId: 'p', originalAspectRatio: 1, isPlaceholder: true },
            });
          } else {
            delete album.settings.pageWidth;
          }
          store.put({ ...record, data: JSON.stringify(album) });
        }
      };
      transaction.oncomplete = () => {
        open.result.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  })
), { name, change });

const getStored = (page: Page, name: string): Promise<string> => page.evaluate(async (wanted) => {
  const { albumDB } = await import('/src/db/index.ts' as string);
  return (await albumDB.getAll()).find((record: { name: string }) => record.name === wanted)?.data;
}, name);

const nameInput = (page: Page) => page.getByTestId('album-name-input');

async function createAlbum(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Album name...').last().fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(nameInput(page)).toHaveValue(name);
}

const openList = (page: Page) => page.getByRole('button', { name: 'Open album list' }).click();
const item = (page: Page, name: string) => page.getByTestId('album-list-item').filter({ hasText: name });

test.beforeEach(async ({ appPage: page }) => {
  await openList(page);
  await createAlbum(page, 'Newer');
  await createAlbum(page, 'Older');
  await expect.poll(() => getStored(page, 'Older')).toBeTruthy();
});

test('an album from a newer version asks to reload, and is left as it is', async ({ appPage: page }) => {
  await changeStored(page, 'Newer', 'newer');
  const before = await getStored(page, 'Newer');
  await item(page, 'Newer').click();
  const notice = page.getByTestId('update-notice');
  await expect(notice).toContainText('“Newer” was saved by a newer version of the app. Reload');
  await expect(nameInput(page)).toHaveValue('Older');

  await notice.getByTestId('update-dismiss').click();
  await expect(notice).toHaveCount(0);
  await openList(page);
  await item(page, 'Newer').click();
  await notice.getByTestId('update-reload').click();
  await expect(notice).toHaveCount(0);
  await expect(nameInput(page)).toHaveValue('Older');
  expect(await getStored(page, 'Newer')).toBe(before);
});

test('at the start, another album opens meanwhile', async ({ appPage: page }) => {
  await changeStored(page, 'Newer', 'newer');
  const before = await getStored(page, 'Newer');
  await page.evaluate(async () => {
    const { albumStorage } = await import('/src/services/storage.ts' as string);
    const { id } = (await albumStorage.getAllAlbums()).find((album: { name: string }) => album.name === 'Newer');
    await albumStorage.setCurrentAlbumId(id);
  });
  await page.reload();
  const notice = page.getByTestId('update-notice');
  await expect(notice).toContainText('Reload to get the latest version');
  await expect(nameInput(page)).toHaveValue('Older');

  // Reloading does not help here, since there is no newer version. The album stays the one to open.
  await notice.getByTestId('update-reload').click();
  await expect(notice).toContainText("“Newer” needs a newer version of the app, which this site doesn't have yet");
  expect(await getStored(page, 'Newer')).toBe(before);
});

test('a damaged album does not ask to reload', async ({ appPage: page }) => {
  await changeStored(page, 'Newer', 'damaged');
  const failed = page.waitForEvent('console', (message) => message.text().includes('Failed to load album'));
  await item(page, 'Newer').click();
  await failed;
  await expect(page.getByTestId('update-notice')).toHaveCount(0);
  await expect(nameInput(page)).toHaveValue('Older');
});
