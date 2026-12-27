import { randomUUID } from 'node:crypto';
import { devices, type Browser, type Page } from 'playwright/test';
import shareView from '../../netlify/functions/share-view';
import { getStorage } from '../../netlify/lib/storage';
import type { SharedAlbum } from '../../src/types/server';
import { addFrame, admin, createAlbum, createUser, expect, expectStatus, newClient, test, type TestUser } from './fixtures';
import { createPng, idOf } from './photos';

const settings = { pageWidth: 10, pageHeight: 10, unit: 'inch', isSquare: true, maxPages: 40 };
const box = { x1: 0, y1: 0, x2: 0.5, y2: 1 };

const callView = (code: unknown) => shareView(new Request('http://localhost/.netlify/functions/share-view', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
}));

async function saveAlbum(user: TestUser, id: string, rev: number, data: object): Promise<void> {
  const { data: [row] } = await user.client.rpc('save_album', {
    p_id: id, p_data: { id, name: 'Trip', settings, spreads: [], imagePool: [], createdAt: 1, updatedAt: 1, ...data }, p_expected_rev: rev, p_save_id: randomUUID(),
  }).throwOnError();
  expect(row.saved).toBe(true);
}
const share = async (user: TestUser, id: string): Promise<string | null> => (
  (await user.client.rpc('share_album', { p_id: id }).throwOnError()).data
);

/** Stores a photo as if it had been uploaded. */
async function addAsset(user: TestUser, photo: Buffer): Promise<string> {
  const id = idOf(photo);
  await getStorage().write(user.id, id, 'preview', photo, 'image/png');
  await admin.from('assets').insert({ owner_id: user.id, id, mime_type: 'image/png', bytes: photo.length, status: 'ready' }).throwOnError();
  return id;
}

const image = (assetId: string | null, content: object = {}) => ({
  id: randomUUID(), type: 'image', box, content: { assetId, sourceId: 'google-photos', sourceImageId: 'secret-id', takenOn: '2026-05-04', ...content },
});
const spread = (elements: object[] = [], values: object = {}) => ({ id: randomUUID(), versionId: randomUUID(), elements, ...values });

/** Somebody else's browser, which has never seen the app. */
async function openAsVisitor(browser: Browser, url: string, options = {}): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto(url);
  return page;
}

test('a link only shows what is on the pages', async ({ user }) => {
  const id = randomUUID();
  const onPage = await addAsset(user, await createPng(300, 200, 1));
  const inPool = await addAsset(user, await createPng(300, 200, 2));
  await saveAlbum(user, id, 0, {
    imagePool: [{ id: randomUUID(), assetId: inPool }], tags: [{ id: 'tag', name: 'Grandma' }],
    spreads: [spread([image(onPage), image(null, { isPlaceholder: true }), image(`sha256-${'0'.repeat(64)}`)])],
  });
  const code = await share(user, id);
  expect(code).toMatch(/^[\w-]{24}$/);
  expect(await share(user, id)).toBe(code);

  const response = await callView(code);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const text = await response.text();
  expect(text).not.toContain('Grandma');
  for (const hidden of [inPool, user.email, 'imagePool', 'secret-id', 'takenOn', '/original', code!]) expect(text).not.toContain(hidden);
  const album = JSON.parse(text) as SharedAlbum;
  expect(album).toMatchObject({ name: 'Trip', rev: 1, settings });
  expect(album.spreads[0].elements).toHaveLength(2);
  expect(Object.keys(album.photoUrls)).toEqual([onPage]);
  expect((await fetch(album.photoUrls[onPage])).ok).toBe(true);

  // Dates that are printed on the photos are not hidden.
  await saveAlbum(user, id, 1, { settings: { ...settings, showPhotoDates: true }, spreads: [spread([image(onPage)])] });
  expect(await (await callView(code)).text()).toContain('2026-05-04');
});

test('only the owner can share an album, see its link, or stop sharing', async ({ user }) => {
  const other = await createUser();
  const id = randomUUID();
  await saveAlbum(user, id, 0, {});
  const code = await share(user, id);

  expect(await share(other, id)).toBeNull();
  await other.client.rpc('unshare_album', { p_id: id }).throwOnError();
  expect((await other.client.from('album_shares').select()).data).toEqual([]);
  expect((await newClient().from('album_shares').select()).error).not.toBeNull();
  for (const client of [newClient(), user.client]) {
    expect((await client.rpc('get_shared_album', { p_code: code })).error?.code).toBe('42501');
  }
  expect((await user.client.from('album_shares').insert({ code: 'a'.repeat(24), owner_id: user.id, album_id: id })).error).not.toBeNull();
  expect((await user.client.from('album_shares').select('code')).data).toEqual([{ code }]);
  expect((await callView(code)).status).toBe(200);
});

test('a link stops working for good, and guesses never work', async ({ user }) => {
  const id = randomUUID();
  await saveAlbum(user, id, 0, {});
  const first = await share(user, id);
  await user.client.rpc('unshare_album', { p_id: id }).throwOnError();
  expect((await callView(first)).status).toBe(404);
  const second = await share(user, id);
  expect(second).not.toBe(first);

  // The trash ends sharing, also after the album is restored.
  await user.client.rpc('delete_album', { p_id: id, p_expected_rev: 1 }).throwOnError();
  expect(await share(user, id)).toBeNull();
  await user.client.rpc('restore_album', { p_id: id }).throwOnError();
  expect((await callView(second)).status).toBe(404);

  const third = await share(user, id);
  expect((await callView(third)).status).toBe(200);
  await admin.from('allowed_emails').delete().eq('email', user.email).throwOnError();
  expect((await callView(third)).status).toBe(404);

  for (const code of [undefined, null, '', '%', 'a'.repeat(24), { code: 1 }, [third]]) expect((await callView(code)).status).toBe(404);
  expect((await shareView(new Request('http://localhost/x'))).status).toBe(405);
});

test('sharing an album from the editor, and looking at it on another phone', async ({ user, openDevice, browser }) => {
  const { page } = await openDevice(user);
  await createAlbum(page, 'Holiday');
  await expectStatus(page, 'synced');
  await page.getByTestId('share-album-button').click();
  await page.getByTestId('share-create').click();
  const url = await page.getByTestId('share-link').inputValue();
  await page.getByTestId('modal-close').click();

  const visitor = await openAsVisitor(browser, url, devices['Pixel 7']);
  await expect(visitor.getByTestId('shared-album-name')).toHaveText('Holiday');
  await expect(visitor.getByTestId('shared-position')).toContainText('Page 1 of');
  // Nothing of the app starts, or stays on their device.
  expect(await visitor.evaluate(async () => [
    (await indexedDB.databases()).length, (await navigator.serviceWorker.getRegistrations()).length, localStorage.length,
  ])).toEqual([0, 0, 0]);

  await page.getByTestId('album-name-input').fill('Holiday 2026');
  await addFrame(page);
  await expectStatus(page, 'synced');
  await visitor.reload();
  await expect(visitor.getByTestId('shared-album-name')).toHaveText('Holiday 2026');

  // The dialog finds the link again.
  await page.getByTestId('share-album-button').click();
  await expect(page.getByTestId('share-link')).toHaveValue(url);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('share-stop').click();
  await expect(page.getByTestId('share-create')).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByTestId('shared-message')).toContainText('This link does not work');
  await visitor.context().close();
});

test('swiping, turning the phone, and photos on the shared pages', async ({ user, browser, baseURL }) => {
  const id = randomUUID();
  const assetId = await addAsset(user, await createPng(300, 300, 3));
  await saveAlbum(user, id, 0, {
    spreads: [spread([image(assetId)], { rightBackground: '#00ffff' }), spread(), spread(), spread()],
  });
  const visitor = await openAsVisitor(browser, `${baseURL}/share#${await share(user, id)}`, devices['Pixel 7']);
  const position = visitor.getByTestId('shared-position');
  await expect(position).toHaveText('Page 1 of 8');
  const canvas = visitor.getByTestId('shared-spread-canvas').first();
  await expect(canvas).toHaveAttribute('data-drawn', 'true');
  // The four quarters of the photo on the left page, then the right page.
  const colors = await canvas.evaluate((element) => {
    const { width, height } = element as HTMLCanvasElement;
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    return [[1 / 8, 1 / 4], [3 / 8, 1 / 4], [1 / 8, 3 / 4], [3 / 8, 3 / 4], [3 / 4, 1 / 2]]
      .map(([x, y]) => [...context.getImageData(Math.round(x * width), Math.round(y * height), 1, 1).data.slice(0, 3)].map((v) => Math.round(v / 255)).join(''));
  });
  expect(colors).toEqual(['100', '010', '001', '110', '011']);

  const isInMiddle = (index: number, share: number) => expect.poll(async () => {
    const bounds = (await visitor.getByTestId('shared-spread').nth(index).boundingBox())!;
    return Math.round(Math.abs(bounds.x + bounds.width * share - visitor.viewportSize()!.width / 2));
  }).toBeLessThanOrEqual(1);
  await isInMiddle(0, 0.25);
  await visitor.getByTestId('shared-next').tap();
  await expect(position).toHaveText('Page 2 of 8');
  await isInMiddle(0, 0.75);
  await visitor.getByTestId('shared-next').tap();
  await expect(position).toHaveText('Page 3 of 8');
  await isInMiddle(1, 0.25);

  await visitor.setViewportSize({ width: 839, height: 412 });
  await expect(position).toHaveText('Pages 3–4 of 8');
  await isInMiddle(1, 0.5);
  await visitor.keyboard.press('ArrowLeft');
  await expect(position).toHaveText('Pages 1–2 of 8');
  await visitor.setViewportSize({ width: 412, height: 839 });
  await expect(position).toHaveText('Page 1 of 8');
  await visitor.getByTestId('shared-view-toggle').tap();
  await expect(position).toHaveText('Pages 1–2 of 8');
  // Only pages nearby take up memory.
  await expect(visitor.getByTestId('shared-spread-canvas')).toHaveCount(3);
  await visitor.context().close();
});

test('sharing an album from the menu on a phone', async ({ user, openDevice }) => {
  const { page } = await openDevice(user, devices['Pixel 7']);
  // The album from before signing in is not on the server.
  await expectStatus(page, 'local');
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-share').tap();
  await expect(page.getByTestId('share-local')).toBeVisible();
  await page.getByTestId('modal-close').tap();

  await createAlbum(page, 'Holiday');
  await expectStatus(page, 'synced');
  await page.getByTestId('mobile-menu').tap();
  await expect(page.getByTestId('mobile-account')).toContainText(user.email);
  await page.getByTestId('mobile-share').tap();
  await expect(page.getByTestId('mobile-menu-sheet')).toHaveCount(0);
  await page.getByTestId('share-create').tap();
  await expect(page.getByTestId('share-link')).toHaveValue(/\/share#[\w-]{24}$/);
});
