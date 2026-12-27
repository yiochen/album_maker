import type { Page } from 'playwright/test';
import sharp from 'sharp';
import type { PoolImage } from '../src/types';
import { getTakenOn } from '../src/utils/photoDate';
import { sortByDateTaken } from '../src/utils/poolOrder';
import {
  dragFirstPoolImageToCanvas, dragWithPointerSteps, expect, getCanvasObjectCount, importDummyImages, openAlbumSettings, openImagePool, test,
} from './fixtures';

const poolImage = (image: Partial<PoolImage>): PoolImage => ({
  id: 'image', sourceId: 'uploaded', sourceImageId: 'photo.jpg', assetId: 'asset', filename: 'photo.jpg', mimeType: 'image/jpeg', ...image,
});

/** Settings, and the dates of the photos on the first spread. */
const readAlbum = (page: Page) => page.evaluate(async () => {
  const path = '/src/states/albumStore.ts';
  const { useAlbumStore } = await import(/* @vite-ignore */ path);
  const { settings, spreads } = useAlbumStore.getState().album;
  return {
    isOn: settings.showPhotoDates ?? false,
    versionId: spreads[0].versionId as string,
    dates: spreads[0].elements.map((element: { content: { takenOn?: string } }) => element.content.takenOn ?? null),
  };
});

/** The dates that the canvas draws, with their font sizes in screen pixels at 100% zoom. */
const readDrawnDates = (page: Page) => page.evaluate(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const canvas = (window as any).__FABRIC_CANVAS__;
  const drawn: { text: string; size: number }[] = [];
  const prototype = CanvasRenderingContext2D.prototype;
  const { fillText } = prototype;
  prototype.fillText = function (this: CanvasRenderingContext2D, text: string, ...rest: [number, number]) {
    if (/^\d{4}\.\d\d\.\d\d$/.test(text)) {
      const { a, b } = this.getTransform();
      drawn.push({ text, size: (Math.hypot(a, b) * parseFloat(/([\d.]+)px/.exec(this.font)![1])) / canvas.getZoom() / canvas.getRetinaScaling() });
    }
    return fillText.call(this, text, ...rest);
  };
  canvas.renderAll();
  prototype.fillText = fillText;
  return drawn;
});

test.describe('Dates on photos', () => {
  test('only uses dates that are known', () => {
    const july = new Date(2026, 6, 4, 23, 30).getTime();
    expect(getTakenOn(poolImage({ sourceImageId: `${july}/photo.jpg`, createdAt: july }))).toBe('2026-07-04');
    // Uploads without a camera date have the time of the upload.
    expect(getTakenOn(poolImage({ createdAt: july }))).toBeUndefined();
    const google = { sourceId: 'google-photos', sourceImageId: 'google-id' };
    expect(getTakenOn(poolImage({ ...google, createdAt: july }))).toBe('2026-07-04');
    expect(getTakenOn(poolImage({ ...google, createdAt: new Date(2019, 0, 2, 12).getTime() + 123 }))).toBe('2019-01-02');
    expect(getTakenOn(poolImage(google))).toBeUndefined();
    // Google knows the milliseconds of many photos, but not of all.
    expect(getTakenOn(poolImage({ ...google, createdAt: july + 123 }))).toBe('2026-07-04');
  });

  test('sort photos from old to new, with unknown dates last', () => {
    const day = (date: number) => new Date(2026, 6, date).getTime();
    const google = (id: string, createdAt?: number) => poolImage({ id, sourceId: 'google-photos', createdAt });
    const images = [
      poolImage({ id: 'no camera date', createdAt: day(1) }),
      google('5th', day(5) + 123),
      google('unknown'),
      poolImage({ id: '3rd', sourceImageId: `${day(3)}/photo.jpg` }),
      google('4th', day(4)),
      google('2nd', day(2) + 456),
    ];
    expect(sortByDateTaken(images).map(({ id }) => id)).toEqual(['2nd', '3rd', '4th', '5th', 'no camera date', 'unknown']);
  });

  test('can be turned on for an album, and undone', async ({ appPage: page }) => {
    const buffer = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3a6ea5' } })
      .withExif({ IFD2: { DateTimeOriginal: '2026:07:04 23:30:00' } }).jpeg().toBuffer();
    await openImagePool(page);
    await page.getByTestId('source-selector').selectOption('uploaded');
    await page.getByTestId('file-upload-input').setInputFiles({ name: 'lake.jpg', mimeType: 'image/jpeg', buffer });
    await expect(page.locator('[data-testid="pool-image"] img[alt="lake.jpg"]')).toBeVisible();
    await dragFirstPoolImageToCanvas(page);
    await expect.poll(() => getCanvasObjectCount(page)).toBe(1);
    expect((await readAlbum(page)).dates).toEqual(['2026-07-04']);
    expect(await readDrawnDates(page)).toEqual([]);

    // Like a photo that was placed before the app kept dates.
    await page.evaluate(async () => {
      const path = '/src/states/albumStore.ts';
      const { useAlbumStore } = await import(/* @vite-ignore */ path);
      const { album, updateElement } = useAlbumStore.getState();
      const [{ id, elements: [element] }] = album.spreads;
      updateElement(id, element.id, { content: { ...element.content, takenOn: undefined } });
    });
    const before = await readAlbum(page);
    expect(before.dates).toEqual([null]);

    await openAlbumSettings(page);
    await page.getByTestId('photo-dates-checkbox').check();
    await expect(page.getByTestId('photo-dates-hint')).toHaveCount(0);
    await page.getByTestId('modal-close').click();
    const after = await readAlbum(page);
    expect(after).toMatchObject({ isOn: true, dates: ['2026-07-04'] });
    // Thumbnails are drawn again.
    expect(after.versionId).not.toBe(before.versionId);
    await expect.poll(async () => (await readDrawnDates(page)).map(({ text }) => text)).toEqual(['2026.07.04']);
    const [{ size }] = await readDrawnDates(page);
    expect(size).toBeCloseTo(8, 1); // 6 pt

    // The date keeps its size while a corner is dragged, before anything is saved.
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__FABRIC_CANVAS__.getObjects()[0].set({ scaleX: 0.5, scaleY: 0.5 });
    });
    expect((await readDrawnDates(page))[0].size).toBeCloseTo(size, 1);
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__FABRIC_CANVAS__.getObjects()[0].set({ scaleX: 1, scaleY: 1 });
    });

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readAlbum(page)).isOn).toBe(false);
    expect((await readAlbum(page)).dates).toEqual([null]);
    await expect.poll(() => readDrawnDates(page)).toEqual([]);
  });

  test('says when photos have no known date', async ({ appPage: page }) => {
    await importDummyImages(page);
    await dragWithPointerSteps(page, page.getByTestId('pool-image').first(), page.getByTestId('interaction-layer'));
    await expect.poll(() => getCanvasObjectCount(page)).toBe(1);
    await openAlbumSettings(page);
    await page.getByTestId('photo-dates-checkbox').check();
    await expect(page.getByTestId('photo-dates-hint')).toContainText('1 photo has no known date');
  });
});
