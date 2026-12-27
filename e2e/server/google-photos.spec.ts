import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { devices, type Page } from 'playwright/test';
import googleConnect from '../../netlify/functions/google-connect';
import googleImport from '../../netlify/functions/google-import';
import { decryptToken, encryptToken } from '../../netlify/lib/tokenCrypto';
import { dragFirstPoolImageToCanvas, openImagePool } from '../fixtures';
import { addFrame, admin, createAlbum, createUser, expect, expectStatus, focusWindow, openAlbum, signInOn, test, type TestUser } from './fixtures';
import { createPng, expectLoaded, getServerAssets, idOf, readLocalAssets, watchUploads } from './photos';

const GOOGLE_URL = process.env.TEST_GOOGLE_URL!;
const phone = devices['Pixel 7'];

interface Item {
  id: string;
  filename: string;
  mimeType: string;
  data?: string;
  /** Answers every download with this instead. */
  status?: number;
  /** The same for the small version that the browser asks for. */
  smallStatus?: number;
  /** Answers this many downloads as if it were busy. */
  busyCount?: number;
  delayMs?: number;
}

const item = (filename: string, data: Buffer, options: Partial<Item> = {}): Item => ({
  id: randomUUID(), filename, mimeType: 'image/png', data: data.toString('base64'), ...options,
});

const getGoogleState = async () => (await fetch(`${GOOGLE_URL}/test/state`)).json() as Promise<{
  grants: { code: string; redirectUri: string; refreshCount: number }[];
  sessions: string[];
  downloads: Record<string, number>;
  smallDownloads: Record<string, number>;
}>;

const pick = async (sessionId: string, items: Item[]) => {
  const response = await fetch(`${GOOGLE_URL}/test/pick`, { method: 'POST', body: JSON.stringify({ sessionId, items }) });
  expect(response.ok).toBe(true);
};

/** Google's sign-in window, which gives the code at once. */
const mockSignIn = (page: Page, code: string) => page.addInitScript((given) => {
  Object.assign(window, {
    google: {
      accounts: {
        oauth2: {
          initCodeClient: () => {
            const client: { callback?: (response: { code: string }) => void; requestCode: () => void } = { requestCode: () => client.callback?.({ code: given }) };
            return client;
          },
        },
      },
    },
  });
}, code);

const importButton = (page: Page) => page.getByTestId('import-button');
const poolImages = (page: Page) => page.getByTestId('pool-image');
const status = (page: Page) => page.getByTestId('google-import-status');

/** Taps, and returns the picker session of the window that opens. */
async function openPicker(page: Page, tap: () => Promise<void>): Promise<string> {
  const popup = page.waitForEvent('popup');
  await tap();
  const picker = await popup;
  await picker.waitForURL('**/picker/*/autoclose');
  const sessionId = new URL(picker.url()).pathname.split('/')[2];
  await picker.close();
  return sessionId;
}

/** Signs in to Google Photos in the image pool. */
async function connect(page: Page): Promise<void> {
  await openImagePool(page);
  await importButton(page).click();
  await expect(page.getByTestId('choose-photos-button')).toBeVisible();
}

async function openConnected(openDevice: (user: TestUser) => Promise<{ page: Page }>, user: TestUser, code = `code-${randomUUID()}`) {
  const { page } = await openDevice(user);
  await mockSignIn(page, code);
  await page.reload();
  await createAlbum(page, 'Trip');
  await connect(page);
  return { page, code };
}

const choosePhotos = (page: Page) => openPicker(page, () => page.getByTestId('choose-photos-button').click());
const importAgain = (page: Page) => openPicker(page, () => importButton(page).click());

/** The elements on the pages of the open album. */
const readPlaced = (page: Page) => page.evaluate(async () => {
  const storePath = '/src/states/albumStore.ts';
  const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return useAlbumStore.getState().album.spreads.flatMap((spread: any) => spread.elements);
});

/** Photo IDs on the pages and in the image pool of the user's albums on the server, by album name. */
async function readServerPhotos(user: TestUser): Promise<Record<string, { placed: string[]; pool: string[] }>> {
  const { data } = await admin.from('albums').select('name, data').eq('owner_id', user.id).is('deleted_at', null).throwOnError();
  return Object.fromEntries(data.map(({ name, data: album }) => [name, {
    placed: album.spreads.flatMap((spread: { elements: { content: { assetId: string | null } }[] }) => (
      spread.elements.flatMap(({ content }) => content.assetId ?? [])
    )),
    pool: album.imagePool.map((image: { assetId: string }) => image.assetId).sort(),
  }]));
}

/** Photos whose bytes are on this device. Records of small versions that were replaced have none. */
const readStoredPhotos = async (page: Page) => (await readLocalAssets(page)).filter(({ sizes }) => sizes.length > 0);

const isPending = (assetId: string) => assetId.startsWith('pending-');
const readPlacedIds = async (page: Page) => (
  (await readPlaced(page)).map(({ content }: { content: { assetId: string } }) => content.assetId)
);
const readServerAlbums = async (user: TestUser) => (
  JSON.stringify((await admin.from('albums').select('data').eq('owner_id', user.id).throwOnError()).data)
);

/** Picks one photo and puts its small version on the page, long before the original is there. */
async function placePending(page: Page, photo: Item): Promise<string> {
  const sessionId = await choosePhotos(page);
  await pick(sessionId, [photo]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 5000 });
  await expectLoaded(page, '[data-testid="pool-image"] img', 1);
  await dragFirstPoolImageToCanvas(page);
  await expect.poll(async () => (await readPlacedIds(page)).map(isPending)).toEqual([true]);
  await page.waitForTimeout(500); // Saved
  return sessionId;
}

/** An album with one photo from Google on its page. */
async function openWithPhoto(openDevice: Parameters<typeof openConnected>[0], user: TestUser, photo: Item) {
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [photo]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled();
  await dragFirstPoolImageToCanvas(page);
  await expect.poll(async () => (await readPlaced(page)).length).toBe(1);
  await page.waitForTimeout(100); // dnd-kit ignores clicks for 50 ms after a drop.
  await expect.poll(async () => (await readServerPhotos(user)).Trip?.placed.length, { timeout: 15_000 }).toBe(1);
  return page;
}

/** Closes the app as soon as the server knows about the import. */
async function closeApp(page: Page, sessionId: string): Promise<void> {
  await expect.poll(async () => (
    (await admin.from('import_jobs').select('id').eq('session_id', sessionId).throwOnError()).data.length
  )).toBe(1);
  await page.goto('about:blank');
}

test('tokens are encrypted for one owner, and changes to them are noticed', () => {
  const encrypted = encryptToken('secret-token', 'owner-a');
  expect(encrypted).not.toContain('secret-token');
  expect(encryptToken('secret-token', 'owner-a')).not.toBe(encrypted);
  expect(decryptToken(encrypted, 'owner-a')).toBe('secret-token');
  expect(() => decryptToken(encrypted, 'owner-b')).toThrow();
  const parts = encrypted.split('.');
  parts[3] = Buffer.from('other-token!').toString('base64url');
  expect(() => decryptToken(parts.join('.'), 'owner-a')).toThrow();

  const key = process.env.GOOGLE_TOKEN_KEY;
  try {
    process.env.GOOGLE_TOKEN_KEY = randomBytes(32).toString('base64');
    expect(() => decryptToken(encrypted, 'owner-a')).toThrow();
    process.env.GOOGLE_TOKEN_KEY = 'too-short';
    expect(() => encryptToken('secret-token', 'owner-a')).toThrow('GOOGLE_TOKEN_KEY');
  } finally {
    process.env.GOOGLE_TOKEN_KEY = key;
  }
});

test('imports on the server, without the photos passing through the device', async ({ user, openDevice }) => {
  const photos = await Promise.all([1, 2, 3].map((accent) => createPng(1600, 1200, accent)));
  const heic = await readFile(path.join(import.meta.dirname, '../data/rotated.heic'));
  const { page, code } = await openConnected(openDevice, user);
  const uploads = watchUploads(page);
  const sessionId = await choosePhotos(page);
  await pick(sessionId, [
    ...photos.map((photo, index) => item(`${index}.png`, photo)),
    item('phone.heic', heic, { mimeType: 'image/heic' }),
    item('film.mp4', Buffer.from('film'), { mimeType: 'video/mp4' }),
  ]);
  await expect(status(page)).toBeVisible();
  await expect(poolImages(page)).toHaveCount(4, { timeout: 30_000 });
  await expect(status(page)).toHaveCount(0);
  await expect(importButton(page)).toBeEnabled();
  await expectLoaded(page, '[data-testid="pool-image"] img', 4);
  await expect(page.getByTestId('image-pool-error')).toHaveCount(0);
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);

  // The same IDs as if they had been uploaded, and nothing was sent from here.
  expect((await getServerAssets(user)).map(({ id, status: state }) => [id, state]).sort())
    .toEqual([...photos, heic].map((photo) => [idOf(photo), 'ready']).sort());
  expect(await readStoredPhotos(page)).toEqual([]);
  expect(uploads).toEqual([]);

  const google = await getGoogleState();
  expect(google.sessions).not.toContain(sessionId);
  expect(google.grants.find((grant) => grant.code === code)?.redirectUri).toBe('http://localhost:5174');

  // The database only has encrypted tokens.
  const { data } = await admin.from('google_connections').select().eq('owner_id', user.id).single().throwOnError();
  expect(JSON.stringify(data)).not.toContain('access-');
  expect(JSON.stringify(data)).not.toContain(`refresh-${code}`);
  await expectStatus(page, 'synced');
});

test('photos that were imported before are not added or stored again', async ({ user, openDevice }) => {
  const photo = item('a.png', await createPng(600, 400, 1));
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [photo]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled();
  const [before] = await getServerAssets(user);

  await pick(await importAgain(page), [photo, item('b.png', await createPng(600, 400, 2))]);
  await expect(poolImages(page)).toHaveCount(2, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled();
  const after = await getServerAssets(user);
  expect(after).toHaveLength(2);
  expect(after).toContainEqual(before);
});

test('a photo that was edited at Google is updated on the pages, as one undo step', async ({ user, openDevice }) => {
  const [original, edited] = await Promise.all([createPng(600, 400, 1), createPng(400, 400, 2)]);
  const photo = item('a.png', original);
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [photo]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled();
  await dragFirstPoolImageToCanvas(page);

  const undo = () => page.evaluate(async () => {
    const storePath = '/src/states/albumStore.ts';
    (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState().undo();
  });
  await expect.poll(async () => (await readPlaced(page)).length).toBe(1);
  await page.waitForTimeout(100); // dnd-kit ignores clicks for 50 ms after a drop.
  const [before] = await readPlaced(page);
  expect(before.content.assetId).toBe(idOf(original));
  const after = {
    ...before,
    content: { ...before.content, assetId: idOf(edited), originalWidth: 400, originalHeight: 400, originalAspectRatio: 1 },
  };

  const importEdited = async () => {
    await pick(await importAgain(page), [{ ...photo, data: edited.toString('base64') }]);
    await expect(page.getByTestId('sync-notice')).toContainText('1 photo on your pages was updated from Google Photos', { timeout: 20_000 });
    await expect(importButton(page)).toBeEnabled();
    expect(await readPlaced(page)).toEqual([after]);
    await page.getByTestId('sync-notice-dismiss').click();
  };
  await importEdited();
  await expect(poolImages(page)).toHaveCount(1);

  await undo();
  expect(await readPlaced(page)).toEqual([before]);
  // The image pool has the edited photo already, but the page does not.
  await importEdited();
  await expectStatus(page, 'synced');
  const { data } = await admin.from('albums').select('data').eq('owner_id', user.id).single().throwOnError();
  expect(data!.data.spreads[0].elements[0].content.assetId).toBe(idOf(edited));
});

test('the server updates the album while no device has the app open', async ({ user, openDevice }) => {
  const [original, edited, added] = await Promise.all([1, 2, 3].map((accent) => createPng(600, 400, accent)));
  const photo = item('a.png', original);
  const page = await openWithPhoto(openDevice, user, photo);

  const sessionId = await importAgain(page);
  // Before anything was picked.
  await closeApp(page, sessionId);
  await pick(sessionId, [{ ...photo, data: edited.toString('base64') }, item('b.png', added)]);
  const updated = { Trip: { placed: [idOf(edited)], pool: [idOf(edited), idOf(added)].sort() } };
  await expect.poll(() => readServerPhotos(user), { timeout: 30_000 }).toEqual(updated);

  const { page: other } = await openDevice(user);
  await openAlbum(other, 'Trip');
  await expect.poll(async () => (await readPlaced(other))[0]?.content.assetId, { timeout: 15_000 }).toBe(idOf(edited));

  await page.goto('/');
  await openAlbum(page, 'Trip');
  await expect.poll(async () => (await readPlaced(page))[0]?.content.assetId, { timeout: 15_000 }).toBe(idOf(edited));
  await expectStatus(page, 'synced');
  await other.waitForTimeout(3000);
  expect(await readServerPhotos(user)).toEqual(updated);
});

test('an import that ended while the app was closed does not undo later changes', async ({ user, openDevice }) => {
  const [original, edited] = await Promise.all([1, 2].map((accent) => createPng(600, 400, accent)));
  const photo = item('a.png', original);
  const page = await openWithPhoto(openDevice, user, photo);
  const sessionId = await importAgain(page);
  await closeApp(page, sessionId);
  await pick(sessionId, [{ ...photo, data: edited.toString('base64') }]);
  await expect.poll(async () => (await readServerPhotos(user)).Trip.placed, { timeout: 30_000 }).toEqual([idOf(edited)]);
  await expect.poll(async () => (
    (await admin.from('import_jobs').select('status').eq('session_id', sessionId).single().throwOnError()).data.status
  )).toBe('done');

  const { page: other } = await openDevice(user);
  await openAlbum(other, 'Trip');
  await expect.poll(async () => (await readPlaced(other))[0]?.content.assetId, { timeout: 15_000 }).toBe(idOf(edited));
  await other.evaluate(async () => {
    const storePath = '/src/states/albumStore.ts';
    const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
    const { album, deleteElement, clearPool } = useAlbumStore.getState();
    deleteElement(album.spreads[0].id, album.spreads[0].elements[0].id);
    clearPool();
  });
  const cleared = { Trip: { placed: [], pool: [] } };
  await expect.poll(() => readServerPhotos(user), { timeout: 15_000 }).toEqual(cleared);

  await page.goto('/');
  await openAlbum(page, 'Trip');
  await expect.poll(async () => (await readPlaced(page)).length, { timeout: 15_000 }).toBe(0);
  await page.waitForTimeout(4000);
  expect(await readPlaced(page)).toEqual([]);
  expect(await readServerPhotos(user)).toEqual(cleared);
});

test('changes that were not synced yet are kept together with an import', async ({ user, openDevice }) => {
  const [original, edited] = await Promise.all([1, 2].map((accent) => createPng(600, 400, accent)));
  const photo = item('a.png', original);
  const page = await openWithPhoto(openDevice, user, photo);

  const sessionId = await importAgain(page);
  await page.route('**/rpc/save_album', (route) => route.abort());
  await addFrame(page);
  await expect.poll(async () => (await readPlaced(page)).length).toBe(2);
  await page.waitForTimeout(500); // Saved
  await closeApp(page, sessionId);
  await pick(sessionId, [{ ...photo, data: edited.toString('base64') }]);
  const updated = { Trip: { placed: [idOf(edited)], pool: [idOf(edited)] } };
  await expect.poll(() => readServerPhotos(user), { timeout: 30_000 }).toEqual(updated);

  await page.unroute('**/rpc/save_album');
  await page.goto('/');
  await openAlbum(page, 'Trip');
  await expectStatus(page, 'synced');
  await expect.poll(async () => {
    const { data } = await admin.from('albums').select('data').eq('owner_id', user.id).throwOnError();
    return data.map(({ data: album }) => album.spreads[0].elements.length);
  }, { timeout: 15_000 }).toEqual([2]);
  // No conflict copy.
  expect(await readServerPhotos(user)).toEqual(updated);
  expect((await readPlaced(page)).map(({ content }: { content: { assetId: string | null } }) => content.assetId)).toEqual([idOf(edited), null]);
});

test('an import does not bring back an album that is deleted meanwhile', async ({ user, openDevice }) => {
  const [original, edited] = await Promise.all([1, 2].map((accent) => createPng(600, 400, accent)));
  const photo = item('a.png', original);
  const page = await openWithPhoto(openDevice, user, photo);
  const { page: other } = await openDevice(user);
  await openAlbum(other, 'Trip');
  await expect.poll(async () => (await readPlaced(other)).length, { timeout: 15_000 }).toBe(1);

  const sessionId = await importAgain(page);
  await closeApp(page, sessionId);
  await other.route('**/rest/v1/**', (route) => route.abort());
  await addFrame(other);
  await other.waitForTimeout(500);
  await other.evaluate(async () => {
    const [storagePath, storePath] = ['/src/services/storage.ts', '/src/states/albumStore.ts'];
    const { albumStorage } = await import(/* @vite-ignore */ storagePath);
    const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
    await albumStorage.deleteAlbum(useAlbumStore.getState().album.id);
  });
  await pick(sessionId, [{ ...photo, data: edited.toString('base64') }]);
  await expect.poll(async () => (await readServerPhotos(user)).Trip?.placed, { timeout: 30_000 }).toEqual([idOf(edited)]);

  await other.unroute('**/rest/v1/**');
  await other.reload();
  await expect.poll(async () => 'Trip' in await readServerPhotos(user), { timeout: 15_000 }).toBe(false);
  await other.waitForTimeout(3000);
  expect(Object.keys(await readServerPhotos(user)).filter((name) => name.includes('Trip'))).toEqual([]);
});

test('a photo that fails is reported by name, and the others are imported', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  const busy = item('busy.png', await createPng(600, 400, 2), { busyCount: 2 });
  await pick(await choosePhotos(page), [
    item('good.png', await createPng(600, 400, 1)),
    item('gone.png', Buffer.alloc(0), { status: 404 }),
    item('broken.png', Buffer.from('not a photo')),
    busy,
  ]);
  await expect(page.getByTestId('sync-notice')).toContainText('2 photos could not be imported', { timeout: 30_000 });
  await expect(page.getByTestId('sync-notice')).toContainText('gone.png, broken.png');
  await expect(poolImages(page)).toHaveCount(2);
  expect((await getGoogleState()).downloads[busy.id]).toBe(3);
  expect(await getServerAssets(user)).toHaveLength(2);
});

test('an import that takes longer than one run goes on in the next, also while the app is closed', async ({ user, openDevice }) => {
  const photos = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map((accent) => createPng(300, 200, accent)));
  const { page } = await openConnected(openDevice, user);
  const sessionId = await choosePhotos(page);
  // Three at a time take 3 seconds, and a run ends after 4.
  await pick(sessionId, photos.map((photo, index) => item(`${index}.png`, photo, { delayMs: 3000 })));
  await expect(status(page)).toBeVisible();
  await page.goto('about:blank');

  await expect.poll(async () => (
    (await admin.from('import_jobs').select('status').eq('session_id', sessionId).single()).data?.status
  ), { timeout: 40_000 }).toBe('done');
  const { data } = await admin.from('import_jobs').select('runs').eq('session_id', sessionId).single().throwOnError();
  expect(data.runs).toBeGreaterThan(1);

  await page.goto('/');
  await openAlbum(page, 'Trip');
  await openImagePool(page);
  await expect(poolImages(page)).toHaveCount(9, { timeout: 20_000 });
  await expectStatus(page, 'synced');
});

test('an import whose run died is taken up again', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  const sessionId = await choosePhotos(page);
  const findJobs = async () => (await admin.from('import_jobs').select('id').eq('session_id', sessionId).throwOnError()).data;
  await expect.poll(async () => (await findJobs()).length).toBe(1);
  // The run that waits for the picker loses the job, and the one that has it now is dead.
  await admin.from('import_jobs').update({ run_id: randomUUID(), updated_at: new Date(Date.now() - 120_000).toISOString() })
    .eq('session_id', sessionId).throwOnError();
  await pick(sessionId, [item('a.png', await createPng(300, 200))]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
});

test('photos go to the album they were picked for', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  const sessionId = await choosePhotos(page);
  await createAlbum(page, 'Other');
  await pick(sessionId, [item('a.png', await createPng(300, 200))]);
  await page.waitForTimeout(3000);
  await openImagePool(page);
  await expect(poolImages(page)).toHaveCount(0);
  await openAlbum(page, 'Trip');
  await openImagePool(page);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
});

test('a token that has run out is renewed, and disconnecting ends the access', async ({ user, openDevice }) => {
  const { page, code } = await openConnected(openDevice, user, `short:${randomUUID()}`);
  await pick(await choosePhotos(page), [item('a.png', await createPng(300, 200))]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  const findGrant = async () => (await getGoogleState()).grants.find((grant) => grant.code === code);
  expect((await findGrant())?.refreshCount).toBe(1);

  // Still connected after a reload.
  await page.reload();
  await page.getByTestId('settings-button').click();
  await page.getByTestId('disconnect-google-photos').click();
  await expect(page.getByTestId('account-message')).toContainText('Google Photos is disconnected');
  await expect(page.getByTestId('disconnect-google-photos')).toHaveCount(0);
  expect((await admin.from('google_connections').select().eq('owner_id', user.id)).data).toEqual([]);
  expect(await findGrant()).toBeUndefined();

  await page.getByTestId('modal-close').click();
  await connect(page);
});

test('access that was taken away at Google asks to sign in again', async ({ user, openDevice }) => {
  const { page, code } = await openConnected(openDevice, user);
  await fetch(`${GOOGLE_URL}/revoke`, { method: 'POST', body: new URLSearchParams({ token: `refresh-${code}` }) });
  await page.getByTestId('choose-photos-button').click();
  await expect(page.getByTestId('image-pool-error')).toContainText('Your Google sign-in has expired');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('choose-photos-button')).toBeVisible();
});

test('a phone imports on the server', async ({ user, openDevice }) => {
  const { page } = await openDevice(user, phone);
  await mockSignIn(page, `code-${randomUUID()}`);
  await page.reload();
  await createAlbum(page, 'Phone');
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.getByTestId('mobile-import-google-photos').tap();
  const sessionId = await openPicker(page, () => page.getByTestId('mobile-choose-photos').tap());
  await pick(sessionId, [item('a.png', await createPng(600, 400), { delayMs: 3000 })]);
  await expect(page.getByTestId('mobile-photo')).toHaveCount(1, { timeout: 20_000 });
  await expectLoaded(page, '[data-testid="mobile-photo"] img', 1);
  await expect.poll(() => readStoredPhotos(page), { timeout: 20_000 }).toEqual([]);
});

test('an album that is only on this device does not depend on the server', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await createAlbum(page, 'Local');
  await addFrame(page);
  await page.waitForTimeout(1500); // Saved
  await mockSignIn(page, 'device');
  await signInOn(page, user);
  await page.getByTestId('local-upload-later').click();
  await expectStatus(page, 'local');

  // The app on this device exchanges the code itself, like without an account.
  const exchange = page.waitForRequest('**/.netlify/functions/auth');
  await openImagePool(page);
  await importButton(page).click();
  await exchange;
  expect((await admin.from('google_connections').select().eq('owner_id', user.id)).data).toEqual([]);
});

test('Google tokens and imports are private', async ({ user }) => {
  const { error: refusal } = await user.client.rpc('save_import', {
    p_owner: user.id, p_id: randomUUID(), p_data: {}, p_expected_rev: 0, p_imported: {},
  });
  expect(refusal?.code).toBe('42501');

  const call = (handler: typeof googleConnect, body: object, token?: string) => handler(new Request('http://localhost/', {
    method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {},
  }));
  await admin.from('google_connections').insert({ owner_id: user.id, access_token: 'x', expires_at: new Date().toISOString() }).throwOnError();
  const { data: job } = await admin.from('import_jobs').insert({ owner_id: user.id, session_id: 'private' }).select('id').single().throwOnError();
  await admin.from('import_items').insert({ job_id: job.id, id: 'a', position: 0, filename: 'private.jpg' }).throwOnError();

  // Not even the owner reads them directly.
  for (const table of ['google_connections', 'import_jobs', 'import_items']) {
    expect((await user.client.from(table).select()).error?.code, table).toBe('42501');
  }
  expect((await call(googleImport, { sessionId: 'private' })).status).toBe(401);
  const other = await createUser();
  // The other user has no access to Google, so the server has nothing to say about the session.
  const answer = await call(googleImport, { sessionId: 'private' }, other.session.access_token);
  expect(answer.status).toBe(409);
  expect(await answer.json()).toMatchObject({ code: 'google-not-connected' });
  expect((await call(googleConnect, { code: 'bad' }, other.session.access_token)).status).toBe(400);
  expect((await call(googleConnect, {}, other.session.access_token)).status).toBe(400);
});

test('photos can be used before their originals have arrived', async ({ user, openDevice }) => {
  const original = await createPng(1200, 800, 1);
  const { page } = await openConnected(openDevice, user);
  await placePending(page, item('a.png', original, { delayMs: 8000 }));

  // No other device could show the small version, so the album stays here for now.
  await page.waitForTimeout(3000);
  expect(await getServerAssets(user)).toEqual([]);
  expect(await readServerAlbums(user)).not.toContain('pending-');

  // Changes made meanwhile stay.
  await addFrame(page);
  await expect.poll(async () => (await readPlaced(page)).length).toBe(2);
  const [before] = await readPlaced(page);
  await expect.poll(async () => (await readPlacedIds(page))[0], { timeout: 30_000 }).toBe(idOf(original));
  expect((await readPlaced(page))[0]).toEqual({
    ...before, content: { ...before.content, assetId: idOf(original) },
  });
  await expect(poolImages(page)).toHaveCount(1);
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);

  // The original is not an undo step, and undoing does not bring the small version back.
  const step = (name: 'undo' | 'redo') => page.evaluate(async (action) => {
    const storePath = '/src/states/albumStore.ts';
    (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState()[action]();
  }, name);
  await step('undo');
  expect(await readPlacedIds(page)).toEqual([idOf(original)]);
  await step('undo');
  expect(await readPlacedIds(page)).toEqual([]);
  await step('redo');
  expect(await readPlacedIds(page)).toEqual([idOf(original)]);

  await expectStatus(page, 'synced');
  await expect.poll(() => readServerPhotos(user)).toEqual({ Trip: { placed: [idOf(original)], pool: [idOf(original)] } });
  expect(await readServerAlbums(user)).not.toContain('pending-');
  expect(await readStoredPhotos(page)).toEqual([]);
  await page.reload();
  await openImagePool(page);
  await expectLoaded(page, '[data-testid="pool-image"] img', 1);

  // The token was only in memory.
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('access-');
});

test('originals that arrive while the app is closed take their place when it is opened', async ({ user, openDevice }) => {
  const original = await createPng(1200, 800, 1);
  const { page } = await openConnected(openDevice, user);
  const sessionId = await placePending(page, item('a.png', original, { delayMs: 3000 }));
  await page.goto('about:blank');
  await expect.poll(async () => (
    (await admin.from('import_jobs').select('status').eq('session_id', sessionId).single().throwOnError()).data.status
  ), { timeout: 30_000 }).toBe('done');

  await page.goto('/');
  await expect(page.getByTestId('album-name-input')).toHaveValue('Trip');
  await expect.poll(() => readPlacedIds(page), { timeout: 20_000 }).toEqual([idOf(original)]);
  await expectStatus(page, 'synced');
  await expect.poll(() => readServerPhotos(user)).toEqual({ Trip: { placed: [idOf(original)], pool: [idOf(original)] } });
});

test('originals also arrive in an album that is not open any more', async ({ user, openDevice }) => {
  const original = await createPng(1200, 800, 1);
  const { page } = await openConnected(openDevice, user);
  await placePending(page, item('a.png', original, { delayMs: 5000 }));
  await createAlbum(page, 'Other');
  await expect(async () => {
    await focusWindow(page);
    expect((await readServerPhotos(user)).Trip).toEqual({ placed: [idOf(original)], pool: [idOf(original)] });
  }).toPass({ timeout: 40_000 });
  await openAlbum(page, 'Trip');
  expect(await readPlacedIds(page)).toEqual([idOf(original)]);
});

test('an album that is deleted during the import goes to the trash with its originals', async ({ user, openDevice }) => {
  const original = await createPng(1200, 800, 1);
  const { page } = await openConnected(openDevice, user);
  await placePending(page, item('a.png', original, { delayMs: 5000 }));
  await page.evaluate(async () => {
    const storePath = '/src/states/albumStore.ts';
    const storagePath = '/src/services/storage.ts';
    const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
    const { albumStorage, createNewAlbum } = await import(/* @vite-ignore */ storagePath);
    const { id } = useAlbumStore.getState().album;
    useAlbumStore.getState().setAlbum(createNewAlbum('Next'));
    await albumStorage.deleteAlbum(id);
  });
  await expect(async () => {
    await focusWindow(page);
    const trashed = await page.evaluate(async () => {
      const dbPath = '/src/db/index.ts';
      const { trashDB } = await import(/* @vite-ignore */ dbPath);
      return (await trashDB.getAll()).map(({ data }: { data: string }) => data).join();
    });
    expect(trashed + await readServerAlbums(user)).toContain(idOf(original));
    expect(trashed).not.toContain('"assetId":"pending-');
  }).toPass({ timeout: 40_000 });
  expect(await readServerAlbums(user)).not.toContain('pending-');
});

test('a photo whose original fails stays in a small size, and the user is told', async ({ user, openDevice }) => {
  const small = await createPng(600, 400, 1);
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [item('lost.png', small, { status: 404, smallStatus: 200 })]);
  await expect(page.getByTestId('sync-notice')).toContainText('1 photo is only here in a small size', { timeout: 30_000 });
  await expect(page.getByTestId('sync-notice')).toContainText('lost.png');
  await expect(page.getByTestId('sync-notice')).not.toContainText('could not be imported from Google Photos: lost.png. Pick them again to retry');
  await expect(poolImages(page)).toHaveCount(1);
  // Uploaded like any other photo, so that the album can be synced.
  await expect.poll(async () => (await getServerAssets(user)).map(({ id, status: state }) => [id, state]), { timeout: 30_000 })
    .toEqual([[idOf(small), 'ready']]);
  await expectStatus(page, 'synced');
  expect(await readServerPhotos(user)).toEqual({ Trip: { placed: [], pool: [idOf(small)] } });
});

test('without small versions from Google, photos come with the import', async ({ user, openDevice }) => {
  const photo = await createPng(1200, 800, 1);
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [item('a.png', photo, { smallStatus: 403 })]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled();
  await expect.poll(async () => (await readServerPhotos(user)).Trip?.pool, { timeout: 15_000 }).toEqual([idOf(photo)]);
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);
});

test('this device does not export small versions as if they were originals', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  await placePending(page, item('a.png', await createPng(1200, 800, 1), { delayMs: 20_000 }));
  const message = await page.evaluate(async () => {
    const storePath = '/src/states/albumStore.ts';
    const archivePath = '/src/services/albumArchive.ts';
    const { exportAlbumArchive } = await import(/* @vite-ignore */ archivePath);
    const { album } = (await import(/* @vite-ignore */ storePath)).useAlbumStore.getState();
    return exportAlbumArchive(album).then(() => 'exported', (error: Error) => error.message);
  });
  expect(message).toContain('still arriving from Google Photos');
});

test('the video test copies a video and takes frames from it', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  await page.goto('/video-test');
  const sessionId = await openPicker(page, () => page.getByTestId('video-start').click());
  // 2 seconds of 320 x 180: red, then blue from the first second on, with a white box that moves. The
  // picture is the first frame. Google has no 360p version, but one that stands for 720p.
  const video = await readFile(path.join(import.meta.dirname, 'video-test.webm'));
  const small = await readFile(path.join(import.meta.dirname, 'video-test-small.webm'));
  const still = await readFile(path.join(import.meta.dirname, 'video-test.png'));
  await pick(sessionId, [
    item('photo.png', await createPng(1200, 800, 1)),
    { ...item('clip.webm', video, { mimeType: 'video/webm' }), still: still.toString('base64'), small: small.toString('base64'), metadata: { width: 320, height: 180, videoMetadata: { fps: 10, processingStatus: 'READY' } } } as Item,
  ]);
  await expect(page.getByTestId('video-message')).toContainText('Done', { timeout: 60_000 });
  const result = page.getByTestId('video-0');
  await expect(result).not.toContainText('Problem');
  await expect(result).toContainText("Google's video: 320 x 180, 2.0 s long");
  await expect(result).toContainText('Closest: 0.0 s');
  await expect(result).toContainText('Small (m18) straight to the phone: no. Google answered 404');
  await expect(result).toContainText('Small (m18) through our server: no. Google answered 404');
  await expect(result).toContainText('Small (m22) straight to the phone: 0.0 MB');
  await expect(result).toContainText('Small (m22) through our server: 0.0 MB, copied');
  await expect(result).toContainText('Small video: 160 x 90');
  await expect(result).toContainText('small against full: 0, 0, 0, 0, 0, 0 (');
  await expect(result).toContainText(/Flip book: \d+ pictures/);
  await expect(page.getByTestId('new-cover')).toBeHidden();
  await page.getByLabel('Frame', { exact: true }).first().fill('15');
  // A picture is there at once, and makes way for the exact frame.
  expect(await page.getByTestId('new-cover').evaluate((canvas: HTMLCanvasElement) => (
    [canvas.style.visibility, canvas.getContext('2d')!.getImageData(canvas.width - 5, 5, 1, 1).data[2] > 200]
  ))).toEqual(['visible', true]);
  await expect(page.getByTestId('new-cover')).toBeHidden();
  await page.getByLabel('Next frame').first().click();
  await expect(result).toContainText('1.65 s');
  await expect.poll(() => page.getByTestId('new-player').evaluate((element: HTMLVideoElement) => !element.seeking && element.currentTime)).toBeCloseTo(1.65);
  await page.getByTestId('new-take').click();
  await expect(page.getByTestId('new-picture')).toContainText('320 x 180');
  const [red, , blue] = await page.getByAltText('Chosen frame').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
  expect(blue).toBeGreaterThan(200);
  expect(red).toBeLessThan(60);
  await page.screenshot({ path: test.info().outputPath('video-test.png'), fullPage: true });
  await page.getByTestId('video-delete').click();
  await expect(page.getByTestId('video-message')).toContainText('deleted');
});
