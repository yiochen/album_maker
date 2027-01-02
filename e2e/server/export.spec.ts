import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import exifr from 'exifr';
import JSZip from 'jszip';
import { devices, type Page } from 'playwright/test';
import sharp from 'sharp';
import cleanup from '../../netlify/functions/cleanup';
import { removeExpiredExports } from '../../netlify/lib/exports';
import { getStorage } from '../../netlify/lib/storage';
import type { PageElement } from '../../src/types';
import type { ExportCreateRequest, ServerExport } from '../../src/types/server';
import { readPdf } from '../pdf';
import { addFrame, admin, createUser, expect, expectStatus, openAlbum, test, type TestUser } from './fixtures';
import { GOOGLE_URL, mockSignIn } from './google';
import { createPhoto, createPng, idOf } from './photos';

const PPI = 300;

/** Fills the left page. */
const photoElement = (photo: Buffer, orientation?: [number, number, number, number]) => ({
  id: randomUUID(), type: 'image', box: { x1: 0, y1: 0, x2: 0.5, y2: 1 },
  content: {
    assetId: idOf(photo), sourceId: 'uploaded', sourceImageId: idOf(photo),
    contentTransform: { zoom: 1, panX: 0.5, panY: 0.5, ...(orientation && { orientation }) },
  },
}) as PageElement;

const textElement = (text: string) => ({
  id: randomUUID(), type: 'text', box: { x1: 0.6, y1: 0.1, x2: 0.9, y2: 0.3 },
  content: {
    runs: [{ text, x: 0, baselineY: 26 }], textAlign: 'left', lineHeight: 1.2,
    defaultStyle: { fontFamily: 'Lora, serif', fontSize: 24, fontWeight: 'bold', fontStyle: 'normal', fill: '#000000', underline: false },
  },
}) as PageElement;

/** Puts photos and an album on the server, as if another device had synced them. */
async function saveAlbum(user: TestUser, spreads: PageElement[][], photos: Buffer[] = [], name = 'Trip') {
  const storage = getStorage();
  for (const photo of photos) {
    const { width, height, format } = await sharp(photo).metadata();
    for (const variant of ['original', 'preview', 'thumb'] as const) await storage.write(user.id, idOf(photo), variant, photo, `image/${format}`);
    await admin.from('assets').upsert({
      owner_id: user.id, id: idOf(photo), mime_type: `image/${format}`, width, height, bytes: photo.length, status: 'ready',
    }).throwOnError();
  }
  const id = randomUUID();
  const album = {
    id, name, createdAt: 1, updatedAt: 1, imagePool: [],
    settings: { pageWidth: 4, pageHeight: 5, unit: 'inch', isSquare: false, maxPages: 40 },
    spreads: spreads.map((elements) => ({ id: randomUUID(), versionId: randomUUID(), elements, background: '#ffffff' })),
  };
  await user.client.rpc('save_album', { p_id: id, p_data: album, p_expected_rev: 0, p_save_id: randomUUID() }).throwOnError();
  return album;
}
type SavedAlbum = Awaited<ReturnType<typeof saveAlbum>>;

/** Calls the functions server, which also runs background functions. */
async function call<T>(user: TestUser, name: string, body: object): Promise<{ status: number; body: T }> {
  const response = await fetch(`${process.env.TEST_FUNCTIONS_URL}/.netlify/functions/${name}`, {
    method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${user.session.access_token}` },
  });
  return { status: response.status, body: await response.json() as T };
}

const createRequest = (album: SavedAlbum, options: Partial<ExportCreateRequest> = {}): ExportCreateRequest => ({
  albumId: album.id, rev: 1, name: 'Trip', format: 'jpeg', quality: 0.85,
  files: album.spreads.map(({ id }, index) => ({ spreadId: id, side: null, filename: `${index + 1}.jpeg` })),
  ...options,
});

const listExports = async (user: TestUser, albumId: string) => (
  (await call<{ exports: ServerExport[] }>(user, 'export-list', { albumId })).body.exports
);

async function waitForExport(user: TestUser, albumId: string): Promise<ServerExport> {
  await expect.poll(async () => (await listExports(user, albumId))[0].status, { timeout: 40_000 }).not.toBe('running');
  return (await listExports(user, albumId))[0];
}

const openZip = (data: Buffer | ArrayBuffer) => JSZip.loadAsync(data, { checkCRC32: true });

const downloadZip = async (page: Page, click: () => Promise<void>) => {
  const download = page.waitForEvent('download');
  await click();
  const file = await download;
  return { filename: file.suggestedFilename(), zip: await openZip(await readFile(await file.path())) };
};

const readColor = async (image: Buffer, x: number, y: number) => (
  [...await sharp(image).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer()].map((value) => (value > 127 ? 1 : 0))
);

const openExport = async (page: Page) => {
  await page.goto('/export');
  await expect(page.getByTestId('export-place')).toBeVisible();
};
const generate = async (page: Page) => {
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: /Generate Export/ }).click();
};
const row = (page: Page) => page.getByTestId('server-export');

test('exports pages on the server, with progress and a download', async ({ user, openDevice }) => {
  // Turned by its EXIF orientation: red is stored at the top left, and shown at the top right.
  const turned = await (await createPhoto(1000, 800)).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
  await saveAlbum(user, [[photoElement(turned), textElement('Hello')], [textElement('Second')]], [turned]);
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await openExport(page);
  await generate(page);
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  await expect(row(page)).toHaveAttribute('data-status', 'done', { timeout: 40_000 });

  const { filename, zip } = await downloadZip(page, () => page.getByTestId('server-export-download').click());
  expect(filename).toBe('Trip.zip');
  expect(Object.keys(zip.files)).toEqual(['001.jpeg', '002.jpeg', '003.jpeg', '004.jpeg']);
  const pages = await Promise.all(Object.values(zip.files).map((file) => file.async('nodebuffer')));
  for (const image of pages) {
    const { format, width, height, density } = await sharp(image).metadata();
    expect({ format, width, height, density }).toEqual({ format: 'jpeg', width: 4 * PPI, height: 5 * PPI, density: PPI });
  }
  const corners = await Promise.all([[100, 100], [1100, 100], [100, 1400], [1100, 1400]].map(([x, y]) => readColor(pages[0], x, y)));
  expect(corners).toEqual([[0, 0, 1], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
  // The text is on the second page only.
  expect((await sharp(pages[1]).stats()).channels[0].min).toBeLessThan(50);
  expect((await sharp(pages[2]).stats()).channels[0].min).toBeGreaterThan(250);

  // Only the ZIP is left in the storage.
  const [{ id }] = (await admin.from('export_jobs').select('id').eq('owner_id', user.id).throwOnError()).data;
  await expect(getStorage().exports.read(user.id, `${id}/0`)).rejects.toThrow();
});

test('PNG spreads keep their size, names and resolution', async ({ user }) => {
  const photo = await createPng(400, 500);
  const album = await saveAlbum(user, [[photoElement(photo)]], [photo]);
  const files = [{ spreadId: album.spreads[0].id, side: null, filename: 'Übersicht (1).png' }];
  await call(user, 'export-create', createRequest(album, { format: 'png', name: 'Été 2026', files }));
  const { download } = await waitForExport(user, album.id);
  const response = await fetch(download!.url);
  expect(decodeURIComponent(response.headers.get('Content-Disposition')!)).toContain('Été 2026.zip');
  const data = await response.arrayBuffer();
  expect(data.byteLength).toBe(download!.bytes);
  const zip = await openZip(data);
  expect(Object.keys(zip.files)).toEqual(['Übersicht (1).png']);
  const { format, width, height, density } = await sharp(await zip.files['Übersicht (1).png'].async('nodebuffer')).metadata();
  expect({ format, width, height, density }).toEqual({ format: 'png', width: 8 * PPI, height: 5 * PPI, density: PPI });
});

test('exports a PDF on the server', async ({ user, openDevice }) => {
  const photo = await createPhoto(800, 1000).then((image) => image.jpeg({ quality: 95 }).toBuffer());
  const album = await saveAlbum(user, [[photoElement(photo)], [textElement('Second')]], [photo], '宝宝相册');
  const { page } = await openDevice(user);
  await openAlbum(page, '宝宝相册');
  await openExport(page);
  await page.getByRole('button', { name: 'PDF' }).click();
  await generate(page);
  await expect(row(page)).toHaveAttribute('data-status', 'done', { timeout: 40_000 });
  await expect(row(page)).toContainText('宝宝相册.pdf');
  const download = page.waitForEvent('download');
  await page.getByTestId('server-export-download').click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('宝宝相册.pdf');
  if (process.env.SHOT) await saved.saveAs(`${process.env.SHOT}/server.pdf`);

  const { title, pages } = readPdf(await readFile(await saved.path()));
  expect(title).toBe('宝宝相册');
  // 4 x 5 inches.
  expect(pages.map(({ size }) => size)).toEqual(Array(4).fill([288, 360]));
  const stats = await Promise.all(pages.map(async ({ image }) => {
    const { format, width, height } = await sharp(image).metadata();
    expect({ format, width, height }).toEqual({ format: 'jpeg', width: 4 * PPI, height: 5 * PPI });
    return (await sharp(image).stats()).channels[0].min < 50;
  }));
  // The photo, an empty page, an empty page and the text.
  expect(stats).toEqual([true, false, false, true]);

  const [{ id }] = await listExports(user, album.id);
  await page.getByTestId('server-export-delete').click();
  await expect(row(page)).toHaveCount(0);
  await expect(getStorage().exports.read(user.id, `${id}.pdf`)).rejects.toThrow('is not in the storage');
});

test('goes on while the app is closed, and other devices see it', async ({ user, openDevice }) => {
  const album = await saveAlbum(user, [[textElement('One')], [textElement('Two')], [textElement('Three')]]);
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await openExport(page);
  await generate(page);
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  await page.goto('about:blank');
  await expect.poll(async () => (
    (await admin.from('export_jobs').select('status, runs').eq('album_id', album.id).single()).data
  ), { timeout: 40_000 }).toEqual({ status: 'done', runs: 4 });

  const phone = (await openDevice(user, devices['Pixel 7'])).page;
  await phone.goto('/m');
  await openAlbum(phone, 'Trip');
  await openExport(phone);
  await expect(row(phone)).toHaveAttribute('data-status', 'done');
  const { zip } = await downloadZip(phone, () => phone.getByTestId('server-export-download').tap());
  expect(Object.keys(zip.files)).toHaveLength(6);

  await phone.getByTestId('server-export-delete').tap();
  await expect(row(phone)).toHaveCount(0);
  expect(await listExports(user, album.id)).toEqual([]);
});

test('exports the latest changes of this device', async ({ user, openDevice }) => {
  await saveAlbum(user, [[]]);
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await expectStatus(page, 'synced');
  await addFrame(page);
  await openExport(page);
  await generate(page);
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  const { data } = await admin.from('export_jobs').select('spreads, album_rev').eq('owner_id', user.id).single().throwOnError();
  expect(data.album_rev).toBe(2);
  expect(data.spreads[0].elements).toHaveLength(1);
});

test('a failed export is shown, and exporting on the device still works', async ({ user, openDevice }) => {
  const photo = await createPng(400, 500);
  const broken = Buffer.from('not a photo');
  const album = await saveAlbum(user, [[photoElement(photo)]], [photo]);
  await getStorage().write(user.id, idOf(photo), 'original', broken, 'image/png');
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await openExport(page);
  await generate(page);
  await expect(row(page)).toHaveAttribute('data-status', 'failed', { timeout: 40_000 });
  await expect(row(page)).toContainText('export on this device');
  await expect(page.getByTestId('server-export-download')).toHaveCount(0);

  await getStorage().write(user.id, idOf(photo), 'original', photo, 'image/png');
  await page.getByText('On this device', { exact: true }).click();
  const { zip } = await downloadZip(page, () => generate(page));
  expect(Object.keys(zip.files).sort()).toEqual(['001.jpeg', '002.jpeg']);
  expect(await listExports(user, album.id)).toHaveLength(1);
});

test('photos of the test source are exported, though they are never uploaded', async ({ user }) => {
  const dummy = photoElement(Buffer.from(''));
  Object.assign(dummy.content, { assetId: 'dummy-3B82F6-6000x4000', sourceId: 'dummy-colors', sourceImageId: 'dummy-10-1' });
  const album = await saveAlbum(user, [[dummy]]);
  expect((await call(user, 'export-create', createRequest(album))).status).toBe(200);
  const { status, download } = await waitForExport(user, album.id);
  expect(status).toBe('done');
  const zip = await openZip(await (await fetch(download!.url)).arrayBuffer());
  const image = await zip.files['1.jpeg'].async('nodebuffer');
  expect(await readColor(image, 600, 750)).toEqual([0, 1, 1]);
  expect(await readColor(image, 1800, 750)).toEqual([1, 1, 1]);
});

test('one failing spread is named, and the others are exported', async ({ user }) => {
  const [good, bad] = [await createPng(400, 500, 1), await createPng(400, 500, 2)];
  const album = await saveAlbum(user, [[photoElement(good)], [photoElement(bad)]], [good, bad]);
  await getStorage().remove(user.id, idOf(bad), 'original');
  await call(user, 'export-create', createRequest(album));
  const result = await waitForExport(user, album.id);
  expect(result).toMatchObject({ status: 'done', doneCount: 2, totalCount: 2, failedFilenames: ['2.jpeg'] });
  expect(Object.keys((await openZip(await (await fetch(result.download!.url)).arrayBuffer())).files)).toEqual(['1.jpeg']);
});

test('emoji, and Chinese characters in a Latin font, are exported on the server', async ({ user, openDevice }) => {
  await saveAlbum(user, [[textElement('🎂🍓玩水的和果一起去 ❤️')]]);
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await openExport(page);
  await generate(page);
  const { zip } = await downloadZip(page, () => page.getByTestId('server-export-download').click());
  // The text is on the right page.
  const image = await zip.files['002.jpeg'].async('nodebuffer');
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  if (process.env.SHOT) await writeFile(`${process.env.SHOT}/emoji-page.jpg`, image);
  // Only emoji have colors here.
  let colored = 0;
  for (let index = 0; index < data.length; index += info.channels) if (data[index] - data[index + 2] > 100) colored += 1;
  expect(colored).toBeGreaterThan(1000);
});

test('text that the fonts can not show is exported on the device instead', async ({ user, openDevice }) => {
  await saveAlbum(user, [[textElement('생일 day')]]);
  const { page } = await openDevice(user);
  await openAlbum(page, 'Trip');
  await openExport(page);
  await generate(page);
  await expect(page.getByTestId('export-error-banner')).toContainText('no font for these characters: 생 일', { timeout: 20_000 });
  const { zip } = await downloadZip(page, () => page.getByTestId('export-on-device-instead').click());
  expect(Object.keys(zip.files)).toHaveLength(2);
});

test('refuses what it can not export', async ({ user }) => {
  const photo = await createPng(400, 500, 3);
  const album = await saveAlbum(user, [[photoElement(photo)]]);
  const create = async (options: Partial<ExportCreateRequest>) => {
    const { status, body } = await call<{ code: string }>(user, 'export-create', createRequest(album, options));
    return [status, body.code];
  };
  const file = { spreadId: album.spreads[0].id, side: null, filename: 'a.jpeg' };
  expect(await create({})).toEqual([409, 'not-uploaded']);
  expect(await create({ rev: 2 })).toEqual([409, 'album-changed']);
  for (const options of [
    { files: [] }, { files: [{ ...file, spreadId: 'other' }] }, { files: [{ ...file, filename: '../a.jpeg' }] }, { files: [{ ...file, filename: '..' }] },
    { files: [file, { ...file, filename: 'A.JPEG' }] }, { quality: 2 }, { format: 'gif' as 'png' }, { name: 'a/b' }, { albumId: 'x' },
  ]) expect(await create(options), JSON.stringify(options)).toEqual([400, 'bad-request']);
  expect(await listExports(user, album.id)).toEqual([]);
});

test('an export whose run died is taken up again', async ({ user }) => {
  const album = await saveAlbum(user, [[textElement('One')]]);
  const { data: job } = await admin.from('export_jobs').insert({
    owner_id: user.id, album_id: album.id, album_rev: 1, settings: album.settings, spreads: album.spreads, name: 'Trip', format: 'jpeg', quality: 0.8,
    run_id: randomUUID(), updated_at: new Date(Date.now() - 120_000).toISOString(),
  }).select('id').single().throwOnError();
  await admin.from('export_items').insert({ job_id: job.id, position: 0, spread_id: album.spreads[0].id, filename: '1.jpeg' }).throwOnError();
  expect((await waitForExport(user, album.id)).status).toBe('done');
});

test('a running export can be cancelled, and leaves nothing behind', async ({ user }) => {
  const album = await saveAlbum(user, Array.from({ length: 6 }, (_, index) => [textElement(`Page ${index}`)]));
  const { body: { id } } = await call<ServerExport>(user, 'export-create', createRequest(album));
  await expect.poll(async () => (await listExports(user, album.id))[0].doneCount, { intervals: [50] }).toBeGreaterThan(0);
  expect((await call(user, 'export-delete', { id })).status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  expect((await admin.from('export_jobs').select('id').eq('id', id)).data).toEqual([]);
  for (const name of [`${id}.zip`, ...Array.from({ length: 6 }, (_, index) => `${id}/${index}`)]) {
    await expect(getStorage().exports.read(user.id, name), name).rejects.toThrow('is not in the storage');
  }
});

test('exports are deleted after a week', async ({ user }) => {
  const album = await saveAlbum(user, [[textElement('One')]]);
  await call(user, 'export-create', createRequest(album));
  const { id, download } = await waitForExport(user, album.id);
  const context = { admin, storage: getStorage() };
  const days = (count: number) => new Date(Date.now() + count * 24 * 60 * 60_000);
  expect(Math.round((download!.expiresAt - Date.now()) / 86_400_000)).toBe(7);
  await removeExpiredExports(context, days(6));
  expect(await listExports(user, album.id)).toHaveLength(1);

  await admin.from('export_jobs').update({ expires_at: days(-1).toISOString() }).eq('id', id).throwOnError();
  expect(await listExports(user, album.id)).toEqual([]);
  expect((await cleanup()).status).toBe(204);
  expect((await admin.from('export_jobs').select('id').eq('id', id)).data).toEqual([]);
  await expect(getStorage().exports.read(user.id, `${id}.zip`)).rejects.toThrow('is not in the storage');
});

test('exports are private', async ({ user }) => {
  const album = await saveAlbum(user, [[textElement('One')]]);
  await call(user, 'export-create', createRequest(album));
  const { id } = await waitForExport(user, album.id);
  for (const table of ['export_jobs', 'export_items']) {
    expect((await user.client.from(table).select()).error?.code, table).toBe('42501');
  }
  const other = await createUser();
  expect(await listExports(other, album.id)).toEqual([]);
  expect((await call<{ code: string }>(other, 'export-create', createRequest(album))).body.code).toBe('album-changed');
  await call(other, 'export-delete', { id });
  expect(await listExports(user, album.id)).toHaveLength(1);
  const outsider = await createUser({ isAllowed: false });
  expect((await call(outsider, 'export-list', { albumId: album.id })).status).toBe(403);
});

test('large ZIP files are stored in parts', async ({ user }) => {
  const chunk = Buffer.alloc(7_000_000, 'photobook');
  const chunks = async function* () {
    for (let index = 0; index < 6; index++) yield chunk;
  };
  const { exports } = getStorage();
  await exports.writeLarge(user.id, 'large.zip', 'application/zip', chunks());
  expect((await exports.read(user.id, 'large.zip')).equals(Buffer.concat(Array(6).fill(chunk)))).toBe(true);
});

interface GoogleAlbum { title: string; items: { fileName: string; mimeType: string; data: string }[] }
const findGoogleAlbums = async (title: string) => (
  (await (await fetch(`${GOOGLE_URL}/test/albums`)).json() as GoogleAlbum[]).filter((album) => album.title === title)
);
const chooseGoogle = (page: Page) => page.getByTestId('export-target').getByText('Google Photos', { exact: true }).click();

test('saves pages to a new album in Google Photos, in print quality and in order', async ({ user, openDevice }) => {
  const photo = await createPhoto(800, 1000).then((image) => image.jpeg({ quality: 95 }).toBuffer());
  const title = `Trip ${randomUUID()}`;
  await saveAlbum(user, [[photoElement(photo)], [textElement('Second')]], [photo], title);
  const { page } = await openDevice(user, devices['Pixel 7']);
  await mockSignIn(page, randomUUID());
  await page.goto('/m');
  await openAlbum(page, title);
  await openExport(page);
  await page.getByRole('button', { name: 'PDF' }).click();
  await chooseGoogle(page);
  await expect(page.getByRole('button', { name: 'PDF' })).toHaveCount(0);
  await expect(page.getByTestId('export-place')).toHaveCount(0);
  await expect(page.getByLabel('Album Name')).toHaveValue(title);
  await page.waitForTimeout(process.env.SHOT ? 500 : 0); // The cards fade.
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/google-settings.png`, fullPage: true });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Save to Google Photos (4)' }).click();
  await expect(row(page)).toHaveAttribute('data-status', 'done', { timeout: 40_000 });
  await expect(row(page)).toBeInViewport();
  await expect(row(page)).toContainText('4 pictures in a new album in Google Photos');
  await expect(page.getByTestId('server-export-open')).toHaveAttribute('href', /\/picker\/album-/);
  await expect(page.getByTestId('server-export-download')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/google-done.png` });

  const [{ items }] = await findGoogleAlbums(title);
  expect(items.map(({ fileName }) => fileName)).toEqual(['001.jpeg', '002.jpeg', '003.jpeg', '004.jpeg']);
  const files = items.map(({ data }) => Buffer.from(data, 'base64'));
  for (const file of files) {
    const { format, width, height, density, chromaSubsampling } = await sharp(file).metadata();
    expect({ format, width, height, density, chromaSubsampling })
      .toEqual({ format: 'jpeg', width: 4 * PPI, height: 5 * PPI, density: PPI, chromaSubsampling: '4:4:4' });
  }
  const corners = await Promise.all([[100, 100], [1100, 100], [100, 1400], [1100, 1400]].map(([x, y]) => readColor(files[0], x, y)));
  expect(corners).toEqual(await Promise.all([[50, 50], [750, 50], [50, 950], [750, 950]].map(([x, y]) => readColor(photo, x, y))));
  const times = await Promise.all(files.map(async (file) => (await exifr.parse(file)).DateTimeOriginal.getTime()));
  expect(times.map((time) => time - times[0])).toEqual([0, 1000, 2000, 3000]);

  // Nothing is left in the storage, and the access is kept for the next time.
  const [{ id }] = await listExports(user, (await admin.from('albums').select('id').eq('owner_id', user.id).single().throwOnError()).data.id);
  await expect(getStorage().exports.read(user.id, `${id}/0`)).rejects.toThrow('is not in the storage');
  await page.reload();
  await chooseGoogle(page);
  await page.getByText('Each Spread', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Save to Google Photos (2)' }).click();
  await expect(row(page)).toHaveCount(2, { timeout: 20_000 });
  await expect.poll(async () => (await findGoogleAlbums(title))[1]?.items.length, { timeout: 40_000 }).toBe(2);
  const { width } = await sharp(Buffer.from((await findGoogleAlbums(title))[1].items[0].data, 'base64')).metadata();
  expect(width).toBe(8 * PPI);
});

/** Gives the server access to add albums, or only to pick photos. */
const connectFor = (user: TestUser, purpose: 'import' | 'export') => (
  call<object>(user, 'google-connect', { code: `${purpose === 'export' ? 'add:' : ''}${randomUUID()}`, purpose })
);

test('needs access to add to Google Photos, and keeps importing possible', async ({ user }) => {
  const album = await saveAlbum(user, [[textElement('One')]]);
  const create = () => call<{ code: string }>(user, 'export-create', createRequest(album, { isForGoogle: true }));
  expect((await create()).body.code).toBe('google-not-connected');
  expect((await connectFor(user, 'import')).body).toEqual({ googlePhotos: 'connected', googleAlbums: 'disconnected' });
  expect((await create()).body.code).toBe('google-not-connected');
  expect((await connectFor(user, 'export')).body).toEqual({ googlePhotos: 'connected', googleAlbums: 'connected' });
  expect((await call(user, 'export-create', createRequest(album, { isForGoogle: true, format: 'pdf' }))).status).toBe(400);
  // Access from before scopes were noted is for importing.
  await admin.from('google_connections').update({ scopes: null }).eq('owner_id', user.id).throwOnError();
  expect((await create()).body.code).toBe('google-not-connected');
});

for (const { name, problem, addedCount, status } of [
  { name: 'Full', problem: 'storage-full', addedCount: 2, status: 'failed' },
  { name: 'Revoked', problem: 'not-connected', addedCount: 3, status: 'failed' },
  { name: 'Picky', problem: null, addedCount: 3, status: 'done' },
]) {
  test(`tells what went wrong at Google: ${name}`, async ({ user }) => {
    const album = await saveAlbum(user, Array.from({ length: 4 }, (_, index) => [textElement(`Page ${index}`)]));
    await connectFor(user, 'export');
    const files = album.spreads.map(({ id }, index) => ({ spreadId: id, side: null, filename: `00${index + 1}.jpeg` }));
    await call(user, 'export-create', createRequest(album, { isForGoogle: true, name: `${name} ${randomUUID()}`, files }));
    const result = await waitForExport(user, album.id);
    expect(result).toMatchObject({ status, google: { problem, addedCount }, failedFilenames: { Full: ['003.jpeg'], Revoked: [], Picky: ['002.jpeg'] }[name] });
    expect(result.download).toBeUndefined();
  });
}

test('on a phone, an error stays in view below a long list of pages', async ({ user, openDevice }) => {
  const title = `Long ${randomUUID()}`;
  await saveAlbum(user, Array.from({ length: 12 }, () => [textElement('한국어로 쓴 글과 생일 축하')]), [], title);
  const { page } = await openDevice(user, devices['Pixel 7']);
  await page.goto('/m');
  await openAlbum(page, title);
  await openExport(page);
  await generate(page);
  const error = page.getByTestId('export-error-banner');
  await expect(error).toBeInViewport({ ratio: 1, timeout: 20_000 });
  // The button that was tapped is at the very bottom.
  await expect(page.getByRole('button', { name: /Generate Export/ })).toBeInViewport();
  for (const name of ['Retry', 'Dismiss', 'Export on this device']) await expect(error.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/error.png` });
  await error.getByRole('button', { name: 'Dismiss' }).tap();
  await expect(error).toHaveCount(0);
});
