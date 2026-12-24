import { randomUUID } from 'node:crypto';
import { devices, type Page } from 'playwright/test';
import { runCleanup, type CleanupOptions } from '../../netlify/lib/cleanup';
import { getStorage } from '../../netlify/lib/storage';
import {
  addFrame, admin, countFrames, createAlbum, createUser, expect, expectStatus, focusWindow, getServerAlbums, listAlbumNames,
  openAlbum, test, type TestUser,
} from './fixtures';
import { createPng, expectLoaded, expectUploaded, getServerAssets, idOf, pickPhoto, readLocalAssets } from './photos';
import { openImagePool } from '../fixtures';

const DAY_MS = 24 * 60 * 60_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);
const VARIANTS = ['original', 'full', 'preview', 'thumb'] as const;

/** Only for the test's own user, because tests run at the same time. */
const clean = (user: TestUser, days: number, options: Partial<CleanupOptions> = {}) => (
  runCleanup({ admin, storage: getStorage() }, { now: daysFromNow(days), ownerId: user.id, ...options })
);

const hasFiles = async (user: TestUser, id: string) => (
  (await Promise.all(VARIANTS.map((variant) => getStorage().getSize(user.id, id, variant)))).some((size) => size !== null)
);

async function addAsset(user: TestUser, photo: Buffer, values: object = {}): Promise<string> {
  const id = idOf(photo);
  for (const variant of ['original', 'preview', 'thumb'] as const) await getStorage().write(user.id, id, variant, photo, 'image/png');
  await admin.from('assets').insert({
    owner_id: user.id, id, mime_type: 'image/png', bytes: photo.length, derivative_bytes: photo.length * 2, status: 'ready', ...values,
  }).throwOnError();
  return id;
}

const poolImage = (assetId: string) => ({
  id: randomUUID(), sourceId: 'uploaded', assetId, name: 'photo.png', mimeType: 'image/png', width: 300, height: 200, createdAt: 1,
});
const photoSpread = (assetId: string) => ({
  id: randomUUID(), versionId: '1', background: '#ffffff', elements: [{ id: randomUUID(), type: 'image', content: { assetId } }],
});

async function saveAlbum(user: TestUser, id: string, rev: number, { pool = [], placed = [] }: { pool?: string[]; placed?: string[] }): Promise<void> {
  const data = { id, name: 'Trip', imagePool: pool.map(poolImage), spreads: placed.map(photoSpread) };
  const { data: [row] } = await user.client.rpc('save_album', { p_id: id, p_data: data, p_expected_rev: rev, p_save_id: randomUUID() }).throwOnError();
  expect(row.saved).toBe(true);
}
const deleteOnServer = (user: TestUser, id: string, rev: number) => (
  user.client.rpc('delete_album', { p_id: id, p_expected_rev: rev }).throwOnError()
);

async function deleteAlbum(page: Page, name: string): Promise<void> {
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Open album list' }).click();
  await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click();
  await expect(page.locator('.album-list-item-name').getByText(name, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close album list' }).click();
}

async function openTrash(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open album list' }).click();
  await page.getByTestId('open-trash').click();
  await expect(page.getByTestId('trash-dialog')).toBeVisible();
}
async function closeTrash(page: Page): Promise<void> {
  await page.getByTestId('modal-close').click();
  await page.getByRole('button', { name: 'Close album list' }).click();
}
const trashRow = (page: Page, name: string) => page.getByTestId('trash-album').filter({ hasText: name });

// ─── In the app ──────────────────────────────────────────────────────

test('a deleted album can be restored on another device, with its photos', async ({ user, openDevice }) => {
  const laptop = (await openDevice(user)).page;
  await createAlbum(laptop, 'Trip');
  const photo = await createPng(300, 200);
  await pickPhoto(laptop, 'beach.png', photo);
  await expectUploaded(laptop, photo);
  await expectStatus(laptop, 'synced');
  await deleteAlbum(laptop, 'Trip');
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Trip')?.deleted_at).toBeTruthy();

  const phone = (await openDevice(user, devices['Pixel 7'])).page;
  expect(await listAlbumNames(phone)).not.toContain('Trip');
  await openTrash(phone);
  await expect(trashRow(phone, 'Trip')).toContainText('30 days left');
  await expect(trashRow(phone, 'Trip')).not.toContainText('only on this device');
  await trashRow(phone, 'Trip').getByTestId('trash-restore').tap();
  await expect(phone.getByTestId('trash-message')).toContainText('back in your albums');
  await expect(trashRow(phone, 'Trip')).toHaveCount(0);
  await closeTrash(phone);
  await openAlbum(phone, 'Trip');

  await focusWindow(laptop);
  await expect.poll(() => listAlbumNames(laptop)).toContain('Trip');
  await openAlbum(laptop, 'Trip');
  await openImagePool(laptop);
  await expectLoaded(laptop, '[data-testid="pool-image"] img', 1);
  await addFrame(laptop);
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Trip')?.frames).toBe(1);
  await expect(laptop.getByTestId('sync-notice')).toHaveCount(0);
});

test('delete forever asks first, and then no device has the album', async ({ user, openDevice }) => {
  const laptop = (await openDevice(user)).page;
  const other = (await openDevice(user)).page;
  for (const name of ['One', 'Two', 'Three']) await createAlbum(laptop, name);
  await expectStatus(laptop, 'synced');
  await focusWindow(other);
  await expect.poll(() => listAlbumNames(other)).toEqual(expect.arrayContaining(['One', 'Two', 'Three']));
  for (const name of ['One', 'Two', 'Three']) await deleteAlbum(laptop, name);

  await openTrash(laptop);
  laptop.once('dialog', (dialog) => dialog.dismiss());
  await trashRow(laptop, 'One').getByTestId('trash-delete').click();
  await expect(trashRow(laptop, 'One')).toBeVisible();
  let question = '';
  laptop.on('dialog', (dialog) => {
    question = dialog.message();
    return dialog.accept();
  });
  await trashRow(laptop, 'One').getByTestId('trash-delete').click();
  await expect(trashRow(laptop, 'One')).toHaveCount(0);
  expect(question).toContain('“One” forever from all your devices? This cannot be undone.');
  await laptop.getByTestId('trash-empty').click();
  await expect(laptop.getByTestId('trash-dialog')).toContainText('The trash is empty.');
  expect(question).toContain('all 2 albums');

  const { data } = await admin.from('albums').select('name, data').eq('owner_id', user.id).not('purged_at', 'is', null).throwOnError();
  expect(data).toEqual(Array(3).fill({ name: '', data: {} }));
  await focusWindow(other);
  await expect.poll(() => listAlbumNames(other)).not.toContain('One');
  await openTrash(other);
  await expect(other.getByTestId('trash-dialog')).toContainText('The trash is empty.');
});

test('an album deleted offline keeps its last changes, and can be restored offline', async ({ user, openDevice }) => {
  const { page, setOffline } = await openDevice(user);
  await createAlbum(page, 'Train');
  await expectStatus(page, 'synced');
  await setOffline(true);
  await addFrame(page);
  await expectStatus(page, 'waiting');
  await deleteAlbum(page, 'Train');
  await openTrash(page);
  await expect(page.getByTestId('trash-dialog')).toContainText('some albums may be missing');
  await trashRow(page, 'Train').getByTestId('trash-restore').click();
  await expect(trashRow(page, 'Train')).toHaveCount(0);
  await closeTrash(page);
  await openAlbum(page, 'Train');
  await expect.poll(() => countFrames(page)).toBe(1);

  await addFrame(page);
  await expect.poll(() => countFrames(page)).toBe(2);
  await deleteAlbum(page, 'Train');
  await setOffline(false);
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Train'))
    .toMatchObject({ frames: 2, deleted_at: expect.any(String) });
});

test('changes to a deleted album that another device has changed too stay in the trash', async ({ user, openDevice }) => {
  const { page, setOffline } = await openDevice(user);
  await createAlbum(page, 'Both');
  await expectStatus(page, 'synced');
  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Both');
  await openAlbum(other, 'Both');
  await setOffline(true);
  await addFrame(page);
  await addFrame(page);
  await expect.poll(() => countFrames(page)).toBe(2);
  await deleteAlbum(page, 'Both');
  await addFrame(other);
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Both')?.frames).toBe(1);
  await setOffline(false);
  await expect.poll(() => listAlbumNames(page)).toContain('Both');
  await openTrash(page);
  await expect(trashRow(page, 'Both (conflict copy)')).toContainText('only on this device');
  await trashRow(page, 'Both (conflict copy)').getByTestId('trash-restore').click();
  await expect.poll(async () => (await getServerAlbums(user)).map(({ name, frames, deleted_at }) => [name, frames, deleted_at]))
    .toEqual([['Both', 1, null], ['Both (conflict copy)', 2, null]]);
});

test('photos that the server has deleted are deleted on the device, or uploaded again if they are needed', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await createAlbum(page, 'Trip');
  const [kept, unused] = [await createPng(300, 200, 1), await createPng(300, 200, 2)];
  await pickPhoto(page, 'kept.png', kept);
  await expectUploaded(page, kept);
  await createAlbum(page, 'Other');
  await pickPhoto(page, 'unused.png', unused);
  await expectUploaded(page, unused);
  await expectStatus(page, 'synced');
  await deleteAlbum(page, 'Other');
  page.on('dialog', (dialog) => dialog.accept());
  await openTrash(page);
  await trashRow(page, 'Other').getByTestId('trash-delete').click();
  await expect(trashRow(page, 'Other')).toHaveCount(0);

  expect(await clean(user, 6)).toMatchObject({ assets: 0 });
  expect(await clean(user, 8)).toMatchObject({ assets: 1 });
  // As if it had been lost.
  await admin.from('assets').delete().eq('owner_id', user.id).eq('id', idOf(kept)).throwOnError();
  await getStorage().remove(user.id, idOf(kept), 'original');
  await page.reload();
  await expect.poll(async () => (await readLocalAssets(page)).map(({ id }) => id), { timeout: 15_000 }).toEqual([idOf(kept)]);
  await expect.poll(async () => (await getServerAssets(user)).map(({ id, status }) => [id, status]), { timeout: 20_000 }).toEqual([[idOf(kept), 'ready']]);
  await expectUploaded(page, kept);
});

test('the settings show how much storage is used', async ({ user, openDevice }) => {
  const photo = await createPng(300, 200, 5);
  const id = await addAsset(user, photo, { bytes: 3_000_000, derivative_bytes: 500_000 });
  await addAsset(user, await createPng(300, 200, 6), { bytes: 9_000_000, status: 'pending' });
  await addAsset(await createUser(), await createPng(300, 200, 7));
  expect((await user.client.rpc('storage_usage').throwOnError()).data).toEqual([{ bytes: 3_500_000, photo_count: 1 }]);
  const { page } = await openDevice(user);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('storage-usage')).toContainText('for 1 photo.');

  // Sizes that were not noted are measured by the cleanup.
  await admin.from('assets').update({ derivative_bytes: null }).eq('owner_id', user.id).eq('id', id).throwOnError();
  await clean(user, 0);
  expect((await user.client.rpc('storage_usage').throwOnError()).data).toEqual([{ bytes: 3_000_000 + 2 * photo.length, photo_count: 1 }]);
});

test('uploading notes the size of the smaller versions', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await createAlbum(page, 'Trip');
  const photo = await createPng(300, 200);
  await pickPhoto(page, 'a.png', photo);
  await expectUploaded(page, photo);
  const sizes = await Promise.all((['preview', 'thumb'] as const).map((variant) => getStorage().getSize(user.id, idOf(photo), variant)));
  await expect.poll(async () => (await user.client.rpc('storage_usage').throwOnError()).data)
    .toEqual([{ bytes: photo.length + sizes[0]! + sizes[1]!, photo_count: 1 }]);
});

// ─── Cleanup ─────────────────────────────────────────────────────────

test('albums are deleted for good after 30 days in the trash, and their photos a week later', async ({ user }) => {
  const id = randomUUID();
  const photo = await addAsset(user, await createPng(300, 200));
  await saveAlbum(user, id, 0, { placed: [photo] });
  await deleteOnServer(user, id, 1);

  expect(await clean(user, 29)).toEqual({ albums: 0, assets: 0, bytes: 0, exports: 0 });
  expect((await user.client.rpc('restore_album', { p_id: id })).data).toBe(true);
  await deleteOnServer(user, id, 3);
  // The photo is still needed until then, so its week starts now.
  await clean(user, 31);
  const { data } = await admin.from('albums').select('name, data, deleted_at').eq('id', id).single().throwOnError();
  expect(data).toMatchObject({ name: '', data: {}, deleted_at: expect.any(String) });
  expect((await user.client.rpc('restore_album', { p_id: id })).data).toBe(false);
  expect((await admin.from('album_assets').select().eq('album_id', id)).data).toEqual([]);
});

test('only photos that nothing has used for a week are deleted', async ({ user }) => {
  const photos = await Promise.all(Array.from({ length: 6 }, (_, index) => createPng(300, 200, index)));
  const old = { last_used_at: daysFromNow(-8).toISOString() };
  const [unused, inPool, placed, inTrash, recent, unfinished] = await Promise.all(photos.map((photo, index) => addAsset(user, photo, {
    ...(index !== 4 && old), ...(index === 5 && { status: 'pending' }),
  })));
  const [album, deleted] = [randomUUID(), randomUUID()];
  await saveAlbum(user, album, 0, { pool: [inPool], placed: [placed] });
  await saveAlbum(user, deleted, 0, { pool: [inTrash] });
  await deleteOnServer(user, deleted, 1);
  await admin.from('assets').update(old).eq('owner_id', user.id).in('id', [inPool, placed, inTrash]).throwOnError();
  const find = async (days: number) => (await admin.rpc('find_unused_assets', {
    p_before: daysFromNow(days - 7).toISOString(), p_owner: user.id,
  }).throwOnError()).data.map((row: { id: string }) => row.id).sort();
  expect(await find(0)).toEqual([unused, unfinished].sort());
  expect(await find(8)).toEqual([unused, unfinished, recent].sort());

  expect(await clean(user, 0, { isDryRun: true })).toMatchObject({ albums: 0, assets: 2 });
  expect(await getServerAssets(user)).toHaveLength(6);
  expect(await hasFiles(user, unused)).toBe(true);

  expect(await clean(user, 0)).toMatchObject({ assets: 2, bytes: 3 * (photos[0].length + photos[5].length) });
  expect((await getServerAssets(user)).map(({ id }) => id).sort()).toEqual([inPool, placed, inTrash, recent].sort());
  expect(await Promise.all([unused, inPool, placed, inTrash, recent, unfinished].map((id) => hasFiles(user, id))))
    .toEqual([false, true, true, true, true, false]);

  // Taking it out of the last album starts a new week.
  await saveAlbum(user, album, 1, { placed: [placed] });
  expect(await find(0)).toEqual([]);
  expect(await find(8)).toEqual([inPool, recent].sort());
});

test('a deletion that broke off is finished by the next cleanup, and the photo can be uploaded again', async ({ user, openDevice }) => {
  const photo = await createPng(300, 200, 9);
  const id = await addAsset(user, photo, { status: 'deleting' });
  const { page } = await openDevice(user);
  await createAlbum(page, 'Again');
  await pickPhoto(page, 'again.png', photo);
  // While it is being deleted, the app waits.
  await expect(page.getByTestId('photo-upload-status')).toContainText('Waiting', { timeout: 15_000 });
  expect(await clean(user, 0)).toMatchObject({ assets: 1 });
  expect(await hasFiles(user, id)).toBe(false);
  await page.reload();
  await expectUploaded(page, photo);
  expect(await getServerAssets(user)).toMatchObject([{ id, status: 'ready' }]);
});

test('many photos are deleted in one run', async ({ user }) => {
  await admin.from('assets').insert(Array.from({ length: 35 }, (_, index) => ({
    owner_id: user.id, id: `sha256-${String(index).padStart(64, '0')}`, mime_type: 'image/png', bytes: 1, status: 'ready',
    last_used_at: daysFromNow(-10).toISOString(),
  }))).throwOnError();
  expect(await clean(user, 0)).toMatchObject({ assets: 35, bytes: 35 });
  expect(await getServerAssets(user)).toEqual([]);
});

test('nobody can restore, delete or measure what belongs to others', async ({ user }) => {
  const id = randomUUID();
  await saveAlbum(user, id, 0, {});
  await addAsset(user, await createPng(300, 200));
  const other = await createUser();
  // An album that is not in the trash is left alone, even by its owner.
  await user.client.rpc('purge_albums', { p_ids: [id] }).throwOnError();
  expect((await getServerAlbums(user))[0]).toMatchObject({ name: 'Trip', deleted_at: null });
  await deleteOnServer(user, id, 1);
  expect((await other.client.rpc('restore_album', { p_id: id })).data).toBe(false);
  await other.client.rpc('purge_albums', { p_ids: [id] }).throwOnError();
  expect((await getServerAlbums(user))[0]).toMatchObject({ name: 'Trip', deleted_at: expect.any(String) });
  expect((await other.client.rpc('storage_usage').throwOnError()).data).toEqual([{ bytes: 0, photo_count: 0 }]);

  const outsider = await createUser({ isAllowed: false });
  expect((await outsider.client.rpc('restore_album', { p_id: id })).error?.code).toBe('42501');
  expect((await outsider.client.rpc('purge_albums', { p_ids: [id] })).error?.code).toBe('42501');
  const now = new Date().toISOString();
  const internal: [string, object][] = [
    ['purge_album', { p_owner: user.id, p_id: id }], ['find_expired_albums', { p_before: now }], ['purge_expired_albums', { p_before: now }],
    ['find_unused_assets', { p_before: now }], ['claim_unused_assets', { p_before: now, p_owner: null, p_limit: 1 }],
  ];
  for (const [name, params] of internal) expect((await user.client.rpc(name, params)).error?.code, name).toBe('42501');
});
