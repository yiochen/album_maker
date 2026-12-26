import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { devices, type Page } from 'playwright/test';
import googleConnect from '../../netlify/functions/google-connect';
import googleImport from '../../netlify/functions/google-import';
import { decryptToken, encryptToken } from '../../netlify/lib/tokenCrypto';
import { dragFirstPoolImageToCanvas, openImagePool } from '../fixtures';
import { addFrame, admin, createAlbum, createUser, expect, expectStatus, openAlbum, signInOn, test, type TestUser } from './fixtures';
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

  // The same IDs as if they had been uploaded, and nothing was stored or sent here.
  expect((await getServerAssets(user)).map(({ id, status: state }) => [id, state]).sort())
    .toEqual([...photos, heic].map((photo) => [idOf(photo), 'ready']).sort());
  expect(await readLocalAssets(page)).toEqual([]);
  expect(uploads).toEqual([]);

  const google = await getGoogleState();
  expect(google.sessions).not.toContain(sessionId);
  expect(google.grants.find((grant) => grant.code === code)?.redirectUri).toBe('http://localhost:5174');

  // The browser never sees a token, and the database only an encrypted one.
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
  await pick(sessionId, [item('a.png', await createPng(600, 400))]);
  await expect(page.getByTestId('mobile-photo')).toHaveCount(1, { timeout: 20_000 });
  await expectLoaded(page, '[data-testid="mobile-photo"] img', 1);
  expect(await readLocalAssets(page)).toEqual([]);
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

test('the speed test gets small photos in all three ways', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  await page.goto('/speed-test');
  const sessionId = await openPicker(page, () => page.getByTestId('speed-start').click());
  await pick(sessionId, [
    item('a.png', await createPng(1200, 800, 1)), item('b.png', await createPng(1200, 800, 2)), item('c.png', await createPng(1200, 800, 3)),
  ]);
  await expect(page.getByTestId('speed-message')).toContainText('Done', { timeout: 60_000 });
  for (const way of ['google', 'server', 'today']) {
    await expect(page.getByTestId(`speed-${way}`)).toContainText('Loaded: 3 of 3');
    await expect(page.getByTestId(`speed-${way}`)).not.toContainText('Problem');
  }
});
