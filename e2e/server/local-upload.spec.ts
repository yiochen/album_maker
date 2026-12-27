import { randomUUID } from 'node:crypto';
import { devices, type Page } from 'playwright/test';
import { dragFirstPoolImageToCanvas, openImagePool } from '../fixtures';
import {
  admin, createAlbum, expect, expectStatus, focusWindow, getServerAlbums, listAlbumNames, openAlbum, signInOn, test, type TestUser,
} from './fixtures';
import { createPng, expectLoaded, getServerAssets, idOf, isQuadrants, pickPhoto, readLocalAssets, sampleCanvas, watchUploads } from './photos';

const phone = devices['Pixel 7'];

const dialog = (page: Page) => page.getByTestId('local-upload-dialog');
const row = (page: Page, name: string) => page.getByTestId('local-upload-album').filter({ hasText: name });
const start = (page: Page) => page.getByTestId('local-upload-start');
const notice = (page: Page) => page.getByTestId('sync-notice');
const blockStorage = (page: Page) => page.route((url) => url.pathname.includes('/s3/'), (route) => route.abort());

type Json = Record<string, unknown>;

/** Reads a stored album, and replaces it if `change` returns something. Reload afterwards. */
const changeStoredAlbum = (page: Page, name: string, change = 'null') => page.evaluate(async ({ name, change }) => {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open('AlbumEditorDB-v1');
    request.onsuccess = () => resolve(request.result);
  });
  const store = db.transaction('albums', 'readwrite').objectStore('albums');
  const wait = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const record = (await wait(store.getAll())).find((album) => album.name === name);
  const album = JSON.parse(record.data);
  const changed = new Function('album', `return ${change}`)(album);
  if (changed) await wait(store.put({ ...record, data: JSON.stringify(changed) }));
  db.close();
  return album as Record<string, unknown>;
}, { name, change });

const saveOnServer = (user: TestUser, album: Json) => user.client.rpc('save_album', {
  p_id: album.id, p_data: album, p_expected_rev: 0, p_save_id: randomUUID(),
}).throwOnError();

/** Waits until the album is stored on this device with this many photos. */
const waitForSave = (page: Page, name: string, photoCount: number) => expect.poll(async () => (
  ((await changeStoredAlbum(page, name)).imagePool as unknown[]).length
)).toBe(photoCount);

/** An album with one photo on its page and in its pool. */
async function createPhotoAlbum(page: Page, name: string, photo: Buffer): Promise<void> {
  await createAlbum(page, name);
  await pickPhoto(page, `${name}.png`, photo);
  await dragFirstPoolImageToCanvas(page);
  await waitForSave(page, name, 1);
}

test('offers local albums once, uploads the chosen ones, and shows them on another device', async ({ user, openDevice }) => {
  const [shared, own] = [await createPng(2400, 1600, 1), await createPng(1200, 800, 2)];
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Trip', shared);
  await createPhotoAlbum(page, 'Family', shared);
  await pickPhoto(page, 'own.png', own);
  await waitForSave(page, 'Family', 2);
  await createPhotoAlbum(page, 'Test', await createPng(300, 200, 3));
  const uploads = watchUploads(page);

  await signInOn(page, user);
  await expect(row(page, 'Trip').getByRole('checkbox')).toBeChecked();
  // The empty album that every device starts with is not worth uploading.
  await expect(row(page, 'Empty').first().getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByTestId('local-upload-no-wifi-info')).toBeVisible();
  await row(page, 'Test').getByRole('checkbox').uncheck();
  // The shared photo counts once.
  const bytes = shared.length + own.length;
  await expect(start(page)).toHaveText(`Upload 2 albums (${Math.ceil(bytes / 1000)} KB)`);
  expect(await getServerAlbums(user)).toEqual([]);

  await start(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(notice(page)).toContainText('All uploaded. The server has every album you chose, with all its photos.', { timeout: 40_000 });
  expect(uploads).toHaveLength(2);
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['Family', 'Trip']);
  expect((await getServerAssets(user)).map(({ status }) => status)).toEqual(['ready', 'ready']);
  // Computers keep everything.
  expect((await readLocalAssets(page)).every(({ sizes }) => sizes.includes('original'))).toBe(true);

  // Only offered once, but the rest can still be uploaded later.
  await page.reload();
  await page.waitForTimeout(3000);
  await expect(dialog(page)).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('local-upload-progress')).toHaveCount(0);
  await page.getByTestId('local-upload-open').click();
  await expect(row(page, 'Test')).toBeVisible();
  await expect(row(page, 'Trip')).toHaveCount(0);

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toEqual(expect.arrayContaining(['Family', 'Trip']));
  expect(await listAlbumNames(other)).not.toContain('Test');
  await openAlbum(other, 'Family');
  await openImagePool(other);
  await expectLoaded(other, '[data-testid="pool-image"] img', 2);
  await expect.poll(async () => isQuadrants(await sampleCanvas(other)), { timeout: 20_000 }).toBe(true);
});

test('an interrupted upload resumes, and an album is only sent after its photos', async ({ user, openDevice }) => {
  const photo = await createPng();
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Trip', photo);
  await blockStorage(page);
  await signInOn(page, user);
  await start(page).click();
  await expectStatus(page, 'waiting');
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('local-upload-progress')).toContainText('Uploading 1 album. 1 photo left');
  await page.waitForTimeout(3000);
  expect(await getServerAlbums(user)).toEqual([]);

  await page.reload();
  await expectStatus(page, 'waiting');
  expect(await readLocalAssets(page)).toMatchObject([{ id: idOf(photo), sizes: ['original', 'preview', 'thumb'] }]);
  await page.unrouteAll();
  await focusWindow(page);
  await expect(notice(page)).toContainText('All uploaded. The server has every album you chose, with all its photos.', { timeout: 40_000 });
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['Trip']);
  await expectStatus(page, 'synced');
});

test('a phone keeps every original until the server has the album and all its photos', async ({ user, openDevice }) => {
  const photos = await Promise.all([1, 2].map((accent) => createPng(600, 400, accent)));
  const { page } = await openDevice(null, phone);
  await createAlbum(page, 'Phone');
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.getByTestId('mobile-choose-source').tap();
  await page.getByTestId('mobile-file-input').setInputFiles(photos.map((buffer, index) => ({ name: `${index}.png`, mimeType: 'image/png', buffer })));
  await expect(page.getByTestId('mobile-photo')).toHaveCount(2);
  await waitForSave(page, 'Phone', 2);

  await page.goto('/');
  await signInOn(page, user);
  // The buttons can be reached on a phone held sideways.
  const portrait = page.viewportSize()!;
  await page.setViewportSize({ width: portrait.height, height: 340 });
  await start(page).scrollIntoViewIfNeeded();
  await expect(start(page)).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(portrait);
  const isSecond = (postData: string | null) => !!postData?.includes(idOf(photos[1]));
  await page.route('**/asset-upload', (route) => (isSecond(route.request().postData()) ? route.abort() : route.continue()));
  await start(page).tap();
  await expect.poll(async () => (await getServerAssets(user)).filter(({ status }) => status === 'ready').length, { timeout: 20_000 }).toBe(1);
  await expect.poll(async () => (await readLocalAssets(page)).filter(({ syncedTo }) => syncedTo).length, { timeout: 20_000 }).toBe(1);
  await focusWindow(page);
  await page.waitForTimeout(2000);
  expect((await readLocalAssets(page)).map(({ sizes }) => sizes.includes('original'))).toEqual([true, true]);
  expect(await getServerAlbums(user)).toEqual([]);

  await page.unrouteAll();
  await focusWindow(page);
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
  await expect.poll(async () => (await readLocalAssets(page)).map(({ sizes }) => sizes), { timeout: 20_000 })
    .toEqual([['preview', 'thumb'], ['preview', 'thumb']]);
});

test('an album that clashes with one on the server is kept as a copy', async ({ user, openDevice }) => {
  const photo = await createPng();
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Clash', photo);
  await createPhotoAlbum(page, 'Same', photo);
  const clash = await changeStoredAlbum(page, 'Clash');
  await saveOnServer(user, { ...clash, name: 'From the server', spreads: [] });
  await saveOnServer(user, await changeStoredAlbum(page, 'Same'));

  await signInOn(page, user);
  await start(page).click();
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
  await expect(notice(page)).toContainText('Clash (conflict copy)');
  expect((await getServerAlbums(user)).map(({ name, rev, frames }) => [name, rev, frames])).toEqual([
    ['Clash (conflict copy)', 1, 1],
    // Untouched.
    ['From the server', 1, 0],
    // The same content is not a clash.
    ['Same', 1, 1],
  ]);
  expect(await listAlbumNames(page)).toEqual(expect.arrayContaining(['Clash (conflict copy)', 'From the server', 'Same']));
});

test('photos that were never found are reported, and do not hold up the rest', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Old', await createPng());
  await createPhotoAlbum(page, 'New', await createPng(600, 400, 1));
  await changeStoredAlbum(page, 'Old', `{ ...album, imagePool: [...album.imagePool,
    { ...album.imagePool[0], id: 'lost', assetId: 'legacy-upload-gone' },
    { ...album.imagePool[0], id: 'lost-2', assetId: 'sha256-${'0'.repeat(64)}' }] }`);
  await page.reload();
  await signInOn(page, user);
  await expect(row(page, 'Old')).toContainText('2 photos can’t be found on this device');
  await expect(row(page, 'New')).not.toContainText('can’t be found');
  await start(page).click();
  await expect(notice(page)).toContainText('Uploaded, except for photos that are not on this device: “Old” (2).', { timeout: 40_000 });
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['New', 'Old']);
  expect(await getServerAssets(user)).toHaveLength(2);
});

test('a photo the server refuses is reported, and the album is still saved', async ({ user, openDevice }) => {
  test.slow();
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Trip', await createPng());
  await page.route('**/asset-commit', (route) => route.fulfill({ status: 400, json: { code: 'bad-request', error: 'No' } }));
  await signInOn(page, user);
  await start(page).click();
  await expect.poll(async () => (await getServerAlbums(user)).length, { timeout: 60_000 }).toBe(1);
  await expectStatus(page, 'failed');
  await expect(notice(page)).toHaveCount(0);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('local-upload-progress')).toContainText('1 photo could not be uploaded and is only on this device');
  await page.unrouteAll();
  await page.getByTestId('local-upload-retry').click();
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
});

test('waits for Wi-Fi unless the user chooses otherwise', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await page.addInitScript(() => {
    const connection = Object.assign(new EventTarget(), { type: 'cellular' });
    Object.defineProperty(navigator, 'connection', { value: connection });
  });
  await createPhotoAlbum(page, 'First', await createPng(600, 400, 1));
  await createPhotoAlbum(page, 'Second', await createPng(600, 400, 2));
  await signInOn(page, user);
  await expect(page.getByTestId('local-upload-wifi')).toBeChecked();
  await row(page, 'Second').getByRole('checkbox').uncheck();
  await start(page).click();
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('local-upload-progress')).toContainText('Waiting for Wi-Fi to upload 1 album. 1 photo left');
  await page.waitForTimeout(2000);
  expect(await getServerAssets(user)).toEqual([]);

  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { connection } = navigator as any;
    connection.type = 'wifi';
    connection.dispatchEvent(new Event('change'));
  });
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
  await page.getByTestId('sync-notice-dismiss').click();

  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (navigator as any).connection.type = 'cellular';
  });
  await page.getByTestId('local-upload-open').click();
  await row(page, 'Second').getByRole('checkbox').check();
  await start(page).click();
  await page.getByTestId('local-upload-any-connection').click();
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
  expect(await getServerAssets(user)).toHaveLength(2);
});

test('nothing is offered without local work, or while the server stores no photos', async ({ user, openDevice }) => {
  const empty = (await openDevice(user)).page;
  await empty.waitForTimeout(3000);
  await expect(dialog(empty)).toHaveCount(0);
  await focusWindow(empty);
  await empty.waitForTimeout(1000);
  await expect(dialog(empty)).toHaveCount(0);

  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Trip', await createPng(600, 400));
  await page.route('**/.netlify/functions/account', (route) => route.fulfill({
    json: { email: user.email, isStorageConfigured: false },
  }));
  await signInOn(page, user);
  await page.waitForTimeout(3000);
  await expect(dialog(page)).toHaveCount(0);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('account-panel')).toContainText('Photos are not');
  await expect(page.getByTestId('local-upload-open')).toHaveCount(0);

  // Offered as soon as it can store them.
  await page.unrouteAll();
  await page.reload();
  await expect(dialog(page)).toBeVisible({ timeout: 15_000 });
  expect((await admin.from('albums').select('id').eq('owner_id', user.id).throwOnError()).data).toEqual([]);
});

test('an album deleted during its upload is not uploaded or mentioned later', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await createPhotoAlbum(page, 'Gone', await createPng());
  await createPhotoAlbum(page, 'Kept', await createPng(600, 400, 1));
  await changeStoredAlbum(page, 'Gone', `{ ...album, imagePool: [...album.imagePool,
    { ...album.imagePool[0], id: 'lost', assetId: 'legacy-upload-gone' }] }`);
  await page.reload();
  await blockStorage(page);
  await signInOn(page, user);
  await row(page, 'Kept').getByRole('checkbox').uncheck();
  await start(page).click();
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('local-upload-progress')).toContainText('Uploading 1 album');
  await page.getByTestId('modal-close').click();

  page.once('dialog', (confirmation) => confirmation.accept());
  await page.locator('.album-selector-toggle').click();
  await page.getByRole('button', { name: 'Delete Gone' }).click();
  await expect(page.getByTestId('album-list-item').filter({ hasText: 'Gone' })).toHaveCount(0);
  await page.locator('.album-selector-toggle').click();

  await page.unrouteAll();
  await page.getByTestId('settings-button').click();
  await page.getByTestId('local-upload-open').click();
  await start(page).click();
  await expect(notice(page)).toContainText('All uploaded', { timeout: 40_000 });
  await expect(notice(page)).not.toContainText('Gone');
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['Kept']);
});

test('the empty album from before signing in is synced once it gets a photo', async ({ user, openDevice }) => {
  const photo = await createPng();
  const { page } = await openDevice(null);
  await expect(page.getByTestId('album-name-input')).toBeVisible();
  await signInOn(page, user);
  await expectStatus(page, 'local');
  await page.waitForTimeout(2000);
  expect(await getServerAlbums(user)).toEqual([]);

  await pickPhoto(page, 'photo.png', photo);
  await dragFirstPoolImageToCanvas(page);
  await expectStatus(page, 'synced');
  await expect(dialog(page)).toHaveCount(0);
  expect((await getServerAlbums(user)).map(({ frames }) => frames)).toEqual([1]);
  expect((await getServerAssets(user)).map(({ status }) => status)).toEqual(['ready']);
});
