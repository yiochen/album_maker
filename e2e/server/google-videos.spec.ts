import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { devices, type Page } from 'playwright/test';
import shareView from '../../netlify/functions/share-view';
import { runCleanup } from '../../netlify/lib/cleanup';
import { getStorage } from '../../netlify/lib/storage';
import { toVideoId } from '../../netlify/lib/videoId';
import { dragFirstPoolImageToCanvas, dragWithPointerSteps, openImagePool, openPropertiesTab } from '../fixtures';
import { admin, createAlbum, expect, expectStatus, test, type TestUser } from './fixtures';
import {
  choosePhotos, getGoogleState, importAgain, importButton, item, mockSignIn, openConnected, openPicker, pick, poolImages, readPlaced, type Item,
} from './google';
import { createPng, expectLoaded, getServerAssets, idOf } from './photos';

const readData = (name: string) => readFile(path.join(import.meta.dirname, 'data', name));

/** 2 seconds of 320 x 180: red, then blue from the first second on. A white box moves all the time. */
async function createClip(options: Partial<Item> = {}): Promise<Item> {
  const [data, small, still] = await Promise.all(['clip.webm', 'clip-small.webm', 'clip-still.png'].map(readData));
  return item('clip.webm', data, {
    mimeType: 'video/webm', small: small.toString('base64'), still: still.toString('base64'),
    metadata: { width: 320, height: 180, videoMetadata: { fps: 10, processingStatus: 'READY' } },
    ...options,
  });
}

interface Placed { id: string; content: { assetId: string; originalWidth: number; video?: { id: string; fps?: number; time?: number }; contentTransform: object } }
const readPictures = async (page: Page): Promise<Placed[]> => (
  (await readPlaced(page)).filter(({ type }: { type: string }) => type === 'image')
);

const readVideo = async (user: TestUser) => (
  await admin.from('assets').select('id, status, bytes, derivative_bytes').eq('owner_id', user.id).like('id', 'video-%').throwOnError()
).data;
const expectCopied = (user: TestUser) => expect.poll(async () => (await readVideo(user))[0]?.status, { timeout: 20_000 }).toBe('ready');

/** Whether a photo is mostly red or blue, as this device shows it. */
const readColor = (page: Page, assetId: string) => page.evaluate(async (id) => {
  const bitmap = await createImageBitmap(await (await fetch(`/__local__/assets/${id}/full`)).blob());
  const context = new OffscreenCanvas(1, 1).getContext('2d')!;
  context.drawImage(bitmap, 0, 0, 1, 1);
  const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
  return { color: red > blue ? 'red' : 'blue', width: bitmap.width, height: bitmap.height };
}, assetId);

const confirmButton = (page: Page) => page.getByTestId('frame-picker-use');
const slider = (page: Page) => page.getByTestId('frame-picker-slider');

/** Drags to a frame in the open picker and uses it. */
async function chooseFrame(page: Page, frame: number): Promise<void> {
  await expect(slider(page)).toBeEnabled({ timeout: 20_000 });
  await slider(page).fill(String(frame));
  await confirmButton(page).click();
  await expect(page.getByTestId('frame-picker')).toHaveCount(0, { timeout: 20_000 });
}

const select = (page: Page, elementId: string) => page.evaluate((id) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const canvas = (window as any).__FABRIC_CANVAS__;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const target = canvas.getObjects().find((object: any) => object.data?.id === id);
  canvas.setActiveObject(target);
  canvas.fire('selection:created', { selected: [target] });
  canvas.requestRenderAll();
}, elementId);

async function openPickerFor(page: Page, elementId: string): Promise<void> {
  await select(page, elementId);
  const button = page.getByRole('button', { name: 'Choose frame' });
  // The tab closes the panel if it is open already.
  if (!await button.isVisible()) await openPropertiesTab(page);
  await button.click();
}

test('one video shows a different frame in every picture', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  const clip = await createClip();
  const photo = await createPng(600, 400);
  const sessionId = await choosePhotos(page);
  await pick(sessionId, [clip, item('photo.png', photo)]);
  await expect(poolImages(page)).toHaveCount(2, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled({ timeout: 20_000 });
  await expectLoaded(page, '[data-testid="pool-image"] img', 2);
  await expect(page.getByTestId('pool-image-video')).toHaveCount(1);
  await expect(page.locator('[data-testid="pool-image"]:has(img[alt="clip.webm"])').getByTestId('pool-image-video')).toBeVisible();
  await expectCopied(user);
  const videoId = toVideoId(clip.id);
  const sizes = await Promise.all(['clip.webm', 'clip-small.webm'].map(async (name) => (await readData(name)).length));
  expect(await readVideo(user)).toEqual([{ id: videoId, status: 'ready', bytes: sizes[0], derivative_bytes: sizes[1] }]);
  await expect.poll(async () => (await getGoogleState()).sessions).not.toContain(sessionId);

  const chips = page.getByTestId('tag-chip');
  await expect(chips).toHaveText(['Used', 'Photo', 'Video']);
  await chips.filter({ hasText: 'Video' }).click();
  await expect(poolImages(page).getByRole('img', { name: 'photo.png' })).toBeVisible();
  await expect(poolImages(page)).toHaveCount(1);
  await page.getByTestId('tag-show-all').click();

  // The same video twice.
  const dropVideo = () => dragWithPointerSteps(
    page, page.locator('[data-testid="pool-image"]:has(img[alt="clip.webm"])'), page.getByTestId('interaction-layer'),
  );
  await dropVideo();
  await expect.poll(async () => (await readPictures(page)).length).toBe(1);
  await page.waitForTimeout(100);
  // Out of the way, because a photo that is dropped on another one replaces it.
  await page.evaluate(async () => {
    const storePath = '/src/states/albumStore.ts';
    const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
    const { album, updateElement } = useAlbumStore.getState();
    updateElement(album.spreads[0].id, album.spreads[0].elements[0].id, { box: { x1: 0.02, y1: 0.02, x2: 0.2, y2: 0.2 } });
  });
  await dropVideo();
  await expect.poll(async () => (await readPictures(page)).length).toBe(2);
  const still = idOf(Buffer.from(clip.still!, 'base64'));
  const before = await readPictures(page);
  expect(before.map(({ content }) => [content.assetId, content.video])).toEqual(Array(2).fill([still, { id: videoId, fps: 10 }]));

  await page.waitForTimeout(100);
  await openPickerFor(page, before[0].id);
  await chooseFrame(page, 15);
  const [first, second] = await readPictures(page);
  expect(first.content).toMatchObject({ originalWidth: 320, video: { id: videoId, fps: 10, time: 1.55 }, contentTransform: before[0].content.contentTransform });
  expect(second).toEqual(before[1]);
  expect(await readColor(page, first.content.assetId)).toEqual({ color: 'blue', width: 320, height: 180 });

  await openPickerFor(page, second.id);
  await chooseFrame(page, 5);
  const [, secondChosen] = await readPictures(page);
  expect(secondChosen.content.video!.time).toBeCloseTo(0.55);
  expect(await readColor(page, secondChosen.content.assetId)).toMatchObject({ color: 'red' });
  const chosen = await readPictures(page);
  expect(new Set([still, ...chosen.map(({ content }) => content.assetId)]).size).toBe(3);

  // The picker opens where the picture is.
  await openPickerFor(page, first.id);
  await expect(slider(page)).toHaveValue('15');
  await page.screenshot({ path: test.info().outputPath('desktop.png') });
  await page.getByRole('button', { name: 'Next frame' }).click();
  await page.keyboard.press('Delete');
  expect(await readPictures(page)).toEqual(chosen);
  await page.getByTestId('modal-close').click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readPictures(page))[1]).toEqual(before[1]);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => readPictures(page)).toEqual(chosen);

  // The server has the frames like any other photo, and picking the video again changes nothing.
  await expectStatus(page, 'synced');
  await expect.poll(async () => (await getServerAssets(user)).filter(({ status }) => status === 'ready').length, { timeout: 20_000 }).toBe(5);
  await openImagePool(page);
  await pick(await importAgain(page), [{ ...clip, still: (await createPng(320, 180, 9)).toString('base64') }]);
  await expect(importButton(page)).toBeEnabled({ timeout: 20_000 });
  expect(await readPictures(page)).toEqual(chosen);
  await expect(poolImages(page)).toHaveCount(2);
  expect((await getGoogleState()).downloads[clip.id]).toBe(0);
});

test('the video is kept while a picture uses it, and share links do not mention it', async ({ user }) => {
  const id = randomUUID();
  const videoId = toVideoId(randomUUID());
  const frame = await createPng(320, 180);
  const old = '2020-01-01T00:00:00Z';
  const storage = getStorage();
  await storage.write(user.id, videoId, 'original', Buffer.from('film'), 'video/mp4');
  await storage.write(user.id, videoId, 'preview', Buffer.from('small'), 'video/mp4');
  await storage.write(user.id, idOf(frame), 'preview', frame, 'image/png');
  await admin.from('assets').insert([
    { owner_id: user.id, id: videoId, mime_type: 'video/mp4', bytes: 4, derivative_bytes: 5, status: 'ready' },
    { owner_id: user.id, id: idOf(frame), mime_type: 'image/png', bytes: 10, derivative_bytes: 0, status: 'ready' },
  ]).throwOnError();
  const element = {
    id: randomUUID(), type: 'image', box: { x1: 0, y1: 0, x2: 0.5, y2: 1 },
    content: { assetId: idOf(frame), sourceId: 'google-photos', sourceImageId: 'x', video: { id: videoId, fps: 30, time: 1 } },
  };
  const save = async (rev: number, elements: object[]) => {
    const settings = { pageWidth: 10, pageHeight: 10, unit: 'inch', isSquare: true, maxPages: 40 };
    const data = { id, name: 'Trip', settings, imagePool: [], spreads: [{ id: randomUUID(), versionId: '1', elements }], createdAt: 1, updatedAt: 1 };
    await user.client.rpc('save_album', { p_id: id, p_data: data, p_expected_rev: rev, p_save_id: randomUUID() }).throwOnError();
    await admin.from('assets').update({ last_used_at: old }).eq('owner_id', user.id).throwOnError();
  };
  const clean = () => runCleanup({ admin, storage }, { now: new Date(), ownerId: user.id });

  await save(0, [element]);
  expect(await clean()).toMatchObject({ assets: 0 });
  expect((await user.client.rpc('storage_usage').throwOnError()).data).toEqual([{ bytes: 19, photo_count: 1 }]);
  const { data: code } = await user.client.rpc('share_album', { p_id: id }).throwOnError();
  const answer = await (await shareView(new Request('http://localhost/', { method: 'POST', body: JSON.stringify({ code }) }))).text();
  expect(Object.keys(JSON.parse(answer).photoUrls)).toEqual([idOf(frame)]);
  expect(answer).not.toContain('video');

  await save(1, []);
  expect(await clean()).toMatchObject({ assets: 2, bytes: 19 });
  expect(await storage.getSize(user.id, videoId, 'original')).toBeNull();
  expect(await storage.getSize(user.id, videoId, 'preview')).toBeNull();
});

test('without a small version, frames come from the full one', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  await pick(await choosePhotos(page), [await createClip({ small: undefined, delayMs: 4000 })]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled({ timeout: 20_000 });
  await dragFirstPoolImageToCanvas(page);
  await expect.poll(async () => (await readPictures(page)).length).toBe(1);
  await page.waitForTimeout(100);
  await openPickerFor(page, (await readPictures(page))[0].id);
  await expect(page.getByTestId('frame-picker-message')).toContainText('still copying');
  await chooseFrame(page, 12);
  const [{ content }] = await readPictures(page);
  expect(await readColor(page, content.assetId)).toEqual({ color: 'blue', width: 320, height: 180 });
});

test('a video that fails leaves its still, and picking it again gets it', async ({ user, openDevice }) => {
  const { page } = await openConnected(openDevice, user);
  const clip = await createClip({ status: 403, small: undefined });
  const sessionId = await choosePhotos(page);
  await pick(sessionId, [clip]);
  await expect(poolImages(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(importButton(page)).toBeEnabled({ timeout: 20_000 });
  await expect.poll(async () => (await getGoogleState()).sessions, { timeout: 20_000 }).not.toContain(sessionId);
  expect(await readVideo(user)).toEqual([]);
  await dragFirstPoolImageToCanvas(page);
  await expect.poll(async () => (await readPictures(page)).length).toBe(1);
  await page.waitForTimeout(100);
  const [{ id }] = await readPictures(page);
  await openPickerFor(page, id);
  await expect(page.getByTestId('frame-picker-message')).toContainText('Pick it in Google Photos again');
  await expect(confirmButton(page)).toBeDisabled();
  await page.getByTestId('modal-close').click();

  await openImagePool(page);
  await pick(await importAgain(page), [await createClip({ id: clip.id })]);
  await expectCopied(user);
  await openPickerFor(page, id);
  await chooseFrame(page, 15);
  expect(await readColor(page, (await readPictures(page))[0].content.assetId)).toMatchObject({ color: 'blue' });
});

test('on a phone, one page shows several moments of a video', async ({ user, openDevice }) => {
  const { page } = await openDevice(user, devices['Pixel 7']);
  await mockSignIn(page, `code-${randomUUID()}`);
  await page.reload();
  await createAlbum(page, 'Phone');
  await page.getByTestId('mobile-start-from-photos').tap();
  await page.getByTestId('mobile-choose-source').tap();
  await page.getByTestId('mobile-import-google-photos').tap();
  const sessionId = await openPicker(page, () => page.getByTestId('mobile-choose-photos').tap());
  await pick(sessionId, [await createClip(), item('photo.png', await createPng(600, 400))]);
  await expect(page.getByTestId('mobile-photo')).toHaveCount(2, { timeout: 20_000 });
  await expectCopied(user);
  await expect(page.getByTestId('google-import-status')).toHaveCount(0, { timeout: 20_000 });

  await page.locator('[data-testid="mobile-photo"][aria-label="clip.webm"]').tap();
  await page.getByTestId('mobile-photo-again').tap();
  await expect(page.getByTestId('mobile-photo-order')).toHaveText('1, 2');
  await page.screenshot({ path: test.info().outputPath('phone-photos.png') });
  await page.getByTestId('mobile-make-page').tap();
  await page.locator('[data-testid^="mobile-suggestion-"]').first().tap();
  await expect.poll(async () => (await readPictures(page)).length).toBe(2);
  const before = await readPictures(page);

  for (const [index, frame] of [15, 5].entries()) {
    await page.locator(`[data-element-id="${before[index].id}"]`).tap();
    await expect(page.getByTestId('mobile-action-frame')).toBeVisible();
    if (index === 0) {
      // Also on a narrow phone.
      const size = page.viewportSize()!;
      await page.setViewportSize({ ...size, width: 360 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: test.info().outputPath('phone-pill.png') });
      for (const name of ['frame', 'remove']) await expect(page.getByTestId(`mobile-action-${name}`)).toBeInViewport({ ratio: 1 });
      await page.setViewportSize(size);
    }
    await page.getByTestId('mobile-action-frame').tap();
    await expect(slider(page)).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(500);
    if (index === 0) await page.screenshot({ path: test.info().outputPath('phone-frame.png') });
    await chooseFrame(page, frame);
    // Selected still, so a tap would only take the selection away.
    await page.locator(`[data-element-id="${before[index].id}"]`).tap();
  }
  const after = await readPictures(page);
  expect(await Promise.all(after.map(({ content }) => readColor(page, content.assetId)))).toMatchObject([{ color: 'blue' }, { color: 'red' }]);
  await page.waitForTimeout(500);
  await page.screenshot({ path: test.info().outputPath('phone-page.png') });
});
