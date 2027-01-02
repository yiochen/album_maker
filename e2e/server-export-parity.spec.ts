/** Exports drawn on the server must look like those drawn in the browser. Needs no server. */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { Page } from 'playwright/test';
import sharp from 'sharp';
import { exportSpread } from '../netlify/lib/spreadExport';
import type { AlbumSettings, ImageContent, PageElement, Spread, TextStyle } from '../src/types';
import { FONT_FAMILIES, findUnsupportedCharacters, getFamilyFaces, isLargeFont, type FontFaceFile } from '../src/utils/fonts';
import { ELEMENT_SHADOW_PRESETS } from '../src/utils/shadowPresets';
import { createDesignElements } from '../src/services/templateLayout';
import { designedTemplates } from '../src/templates/designedTemplates';
import { expect, test } from './fixtures';

const defaultSettings: AlbumSettings = { pageWidth: 6, pageHeight: 6, unit: 'inch', isSquare: true, maxPages: 40 };
const WIDTH = 3600;
const HEIGHT = 1800;

type Box = [left: number, top: number, width: number, height: number];
const toRect = ([left, top, width, height]: Box) => ({ x1: left, y1: top, x2: left + width, y2: top + height });

let lastId = 0;
const createId = () => `element-${lastId++}`;

const image = (assetId: string | null, box: Box, content: Partial<ImageContent> = {}, element: Partial<PageElement> = {}) => ({
  id: createId(), type: 'image', box: toRect(box), ...element,
  content: { assetId, sourceId: 'uploaded', sourceImageId: assetId, ...content },
}) as PageElement;

const text = (words: string, box: Box, style: TextStyle, element: Partial<PageElement> = {}) => ({
  id: createId(), type: 'text', box: toRect(box), ...element,
  content: {
    runs: [{ text: words, x: 4, baselineY: (style.fontSize ?? 16) * 1.05 }], textAlign: 'left', lineHeight: 1.2,
    defaultStyle: { fontFamily: 'Inter, sans-serif', fontSize: 16, fontWeight: 'normal', fontStyle: 'normal', fill: '#1a1a1a', underline: false, ...style },
  },
}) as PageElement;

/** Smooth areas, hard edges and fine lines, different in every corner. */
const drawPhoto = (width: number, height: number) => sharp(Buffer.from(`
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 120 80" preserveAspectRatio="none">
    <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#ff5a36"/><stop offset=".5" stop-color="#f7e08b"/><stop offset="1" stop-color="#1c4f9c"/></linearGradient></defs>
    <rect width="120" height="80" fill="url(#g)"/><circle cx="25" cy="25" r="15" fill="#0a7d3c"/><rect x="80" y="8" width="30" height="16" fill="#fff"/>
    <path d="M70 70 L90 35 L110 70 Z" fill="#5b1a8b"/>${Array.from({ length: 10 }, (_, i) => `<path d="M${8 + i * 3} 55 V75" stroke="#111"/>`).join('')}
  </svg>`)).flatten();

async function createPhotos() {
  const files = {
    plain: await drawPhoto(1500, 1000).jpeg({ quality: 95 }).toBuffer(),
    // Much larger and much smaller than it is printed.
    large: await drawPhoto(6000, 4000).jpeg({ quality: 90 }).toBuffer(),
    small: await drawPhoto(240, 160).png().toBuffer(),
    turned: await drawPhoto(1500, 1000).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer(),
    wideGamut: await drawPhoto(1500, 1000).withIccProfile('p3').jpeg({ quality: 95 }).toBuffer(),
    transparent: await sharp({ create: { width: 600, height: 400, channels: 4, background: { r: 200, g: 20, b: 90, alpha: 0.4 } } }).png().toBuffer(),
  };
  return Object.fromEntries(Object.entries(files).map(([name, file]) => (
    [name, { id: `sha256-${createHash('sha256').update(file).digest('hex')}`, file }]
  ))) as Record<keyof typeof files, { id: string; file: Buffer }>;
}
type Photos = Awaited<ReturnType<typeof createPhotos>>;

/** Draws with the worker that exports on the device use. */
async function drawInBrowser(page: Page, spread: Spread, photos: Photos, format: 'png' | 'jpeg' = 'png', settings = defaultSettings): Promise<Buffer> {
  const base64 = await page.evaluate(async ({ spread, settings, photos, format }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('AlbumEditorDB-v1');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('assets', 'readwrite');
    for (const { id, bytes } of photos) {
      const original = new Blob([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))]);
      tx.objectStore('assets').put({ id, original, preview: original, thumb: original });
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    const worker = new Worker('/src/workers/exportProcessor.ts', { type: 'module' });
    const { blob, error } = await new Promise<{ blob?: Blob; error?: string }>((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message));
      worker.postMessage({ spread, settings, options: { ppi: 300, format, quality: 0.85 } });
    });
    worker.terminate();
    if (!blob) throw new Error(error);
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1]);
      reader.readAsDataURL(blob);
    });
  }, { spread, settings, format, photos: Object.values(photos).map(({ id, file }) => ({ id, bytes: file.toString('base64') })) });
  return Buffer.from(base64, 'base64');
}

const drawOnServer = async (spread: Spread, photos: Photos, format: 'png' | 'jpeg' = 'png', settings = defaultSettings) => (
  await exportSpread(spread, settings, [null], { format, quality: 0.85 }, async (id) => (
    Object.values(photos).find((photo) => photo.id === id)!.file
  ))
)[0];

interface Region { left: number; top: number; width: number; height: number }

/**
 * How different two images look, from 0 to 255: on average, and the share of clearly visible spots.
 * The blur keeps unequal smoothing of edges from counting, which nobody can see in print at 300 PPI.
 */
async function compare(a: Buffer, b: Buffer, region: Region = { left: 0, top: 0, width: WIDTH, height: HEIGHT }) {
  const [first, second] = await Promise.all([a, b].map(async (file) => {
    const { width, height } = await sharp(file).metadata();
    expect([width, height]).toEqual([WIDTH, HEIGHT]);
    return sharp(file).extract(region).flatten({ background: '#ffffff' }).removeAlpha().blur(2).raw().toBuffer();
  }));
  let sum = 0;
  let visible = 0;
  for (let i = 0; i < first.length; i += 3) {
    const difference = Math.max(...[0, 1, 2].map((channel) => Math.abs(first[i + channel] - second[i + channel])));
    sum += difference;
    if (difference > 24) visible += 1;
  }
  return { average: sum / (first.length / 3), visibleShare: visible / (first.length / 3) };
}

function createPhotoSpread(photos: Photos): Spread {
  const orientations = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0], [-1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0]];
  const elements = [
    ...orientations.map((orientation, index) => image(photos.plain.id, [0.02 + index * 0.12, 0.03, 0.11, 0.2], {
      contentTransform: { zoom: 1 + index * 0.1, panX: 0.2, panY: 0.7, orientation: orientation as [number, number, number, number] },
    })),
    ...ELEMENT_SHADOW_PRESETS.map(({ id }, index) => image(photos.plain.id, [0.03 + index * 0.14, 0.3, 0.1, 0.18], {
      border: { widthPt: 4 + index * 4, color: ['#ffffff', '#20304a', '#c9a227'][index % 3] },
    }, { shadowPreset: id, rotation: index * 13 - 10 })),
    // Across the seam
    image(photos.large.id, [0.44, 0.27, 0.2, 0.26], {}, { rotation: -7, shadowPreset: ELEMENT_SHADOW_PRESETS[0].id }),
    image(photos.small.id, [0.68, 0.28, 0.14, 0.2]),
    image(photos.turned.id, [0.84, 0.28, 0.12, 0.3]),
    image(photos.wideGamut.id, [0.03, 0.6, 0.2, 0.3]),
    image(photos.transparent.id, [0.2, 0.55, 0.12, 0.2]),
    image(null, [0.26, 0.78, 0.1, 0.15], { isPlaceholder: true }),
    {
      id: createId(), type: 'shape', box: toRect([0.42, 0.62, 0.16, 0.3]), rotation: 20, shadowPreset: ELEMENT_SHADOW_PRESETS[1].id,
      content: {
        fill: '#2a9d8f', fillRule: 'evenodd', border: { widthPt: 3, color: '#264653' },
        subpaths: [
          { closed: true, commands: [{ op: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5 }] },
          { closed: true, commands: [{ op: 'moveTo', x: 0.3, y: 0.3 }, { op: 'curveTo', c1x: 0.5, c1y: 0.1, c2x: 0.7, c2y: 0.5, x: 0.7, y: 0.7 }, { op: 'lineTo', x: 0.3, y: 0.7 }, { op: 'closePath' }] },
        ],
      },
    } as PageElement,
    text('Summer 2026', [0.63, 0.65, 0.3, 0.12], { fontFamily: 'Playfair Display, serif', fontSize: 40, fontWeight: 'bold', fill: '#b3261e' }, { rotation: 6, shadowPreset: ELEMENT_SHADOW_PRESETS[0].id }),
    text('Underlined, and cut off where its box ends', [0.63, 0.84, 0.2, 0.05], { fontSize: 20, underline: true }),
  ];
  return { id: 'photos', versionId: '1', background: '#f4efe6', elements };
}

const FACES = FONT_FAMILIES.filter((font) => !isLargeFont(font)).flatMap(getFamilyFaces);
const CHINESE_FACES = FONT_FAMILIES.filter(isLargeFont).flatMap(getFamilyFaces);
/** Emoji of one character and of several, one that Inter also has in black, and Chinese in both writings. */
const FALLBACK_WORDS = 'Hi 🎂🍓玩水的寶 ❤️❤👍🏽👨‍👩‍👧🇨🇳1️⃣ 26';
const lineBox = (index: number): Box => [0.02 + (index % 2) * 0.5, 0.02 + Math.floor(index / 2) * 0.058, 0.46, 0.055];

/** One line for each font file. */
const createTextSpread = (faces: FontFaceFile[], words = 'Hamburgefonstiv ÄÖé 0123 “AVA” fi'): Spread => ({
  id: 'text', versionId: '1', background: '#ffffff',
  elements: faces.map((face, index) => text(
    words,
    lineBox(index),
    { fontFamily: face.family, fontWeight: face.cssWeight === 700 ? 'bold' : 'normal', fontStyle: face.fontStyle, fontSize: 18 },
  )),
});

/** Limits are far above what different canvases do to the same picture, and far below a wrong one. */
test.describe('Exports drawn on the server look like those of the browser', () => {
  test.setTimeout(120_000);

  test('photos, borders, shadows and shapes', async ({ appPage: page }) => {
    const photos = await createPhotos();
    const spread = createPhotoSpread(photos);
    const browser = await drawInBrowser(page, spread, photos);
    const same = await compare(browser, await drawOnServer(spread, photos));
    expect(same.average).toBeLessThan(0.5);
    expect(same.visibleShare).toBeLessThan(0.002);

    // The comparison notices when a single shadow is missing, or a photo is a little off.
    const [first, ...others] = spread.elements;
    const without = spread.elements.map((element) => ({ ...element, shadowPreset: undefined }));
    expect((await compare(browser, await drawOnServer({ ...spread, elements: without }, photos))).visibleShare).toBeGreaterThan(0.002);
    const { x1, x2, ...rest } = first.box;
    const moved = { ...first, box: { ...rest, x1: x1 + 0.005, x2: x2 + 0.005 } } as PageElement;
    expect((await compare(browser, await drawOnServer({ ...spread, elements: [moved, ...others] }, photos))).visibleShare).toBeGreaterThan(0.002);
  });

  test('designed layouts and shapes of photos', async ({ appPage: page }) => {
    const photos = await createPhotos();
    const settings = defaultSettings;
    const shaped = (['rounded', 'arch', 'oval'] as const).map((frameShape, index) => image(
      photos.plain.id, [0.03 + index * 0.16, 0.1, 0.13, 0.5], { border: { widthPt: 6, color: '#b5583a' }, takenOn: '2026-07-04' },
      { frameShape, shadowPreset: ELEMENT_SHADOW_PRESETS[2].id, rotation: index * 5 } as Partial<PageElement>,
    ));
    const design = createDesignElements(designedTemplates.find(({ id }) => id === 'cover-instant-photo')!, settings, 'right')
      .map((element) => (element.type === 'image' ? { ...element, content: { ...element.content, assetId: photos.plain.id, isPlaceholder: false } } : element));
    const spread: Spread = { id: 'shapes', versionId: '1', background: '#ffffff', elements: [...shaped, ...design] };
    const withDates = { ...settings, showPhotoDates: true };
    const { average, visibleShare } = await compare(
      await drawInBrowser(page, spread, photos, 'png', withDates), await drawOnServer(spread, photos, 'png', withDates),
    );
    expect(average).toBeLessThan(0.5);
    expect(visibleShare).toBeLessThan(0.002);
  });

  test('dates have the same printed size on every photo', async ({ appPage: page }) => {
    const file = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#3a6ea5' } }).png().toBuffer();
    const photos = { blue: { id: `sha256-${createHash('sha256').update(file).digest('hex')}`, file } } as unknown as Photos;
    const { id } = (photos as unknown as { blue: { id: string } }).blue;
    const dated = { takenOn: '2026-07-04' };
    const zoomed = { ...dated, contentTransform: { zoom: 3, panX: 0.1, panY: 0.9, orientation: [0, 1, -1, 0] as [number, number, number, number] } };
    const boxes: Box[] = [[0.05, 0.05, 0.1, 0.2], [0.2, 0.05, 0.25, 0.5], [0.55, 0.05, 0.2, 0.2], [0, 0.6, 0.5, 0.4]];
    const spread: Spread = {
      id: 'dates', versionId: '1', background: '#ffffff',
      elements: [
        image(id, boxes[0], dated), image(id, boxes[1], dated), image(id, boxes[2], zoomed), image(id, boxes[3], dated),
        // Without a date: not known, or no room for it.
        image(id, [0.8, 0.05, 0.15, 0.3]), image(id, [0.8, 0.5, 0.04, 0.3], dated),
      ],
    };
    const settings = { ...defaultSettings, showPhotoDates: true };
    const server = await drawOnServer(spread, photos, 'png', settings);
    if (process.env.SHOT) await writeFile(`${process.env.SHOT}/dates.png`, server);
    const { average, visibleShare } = await compare(await drawInBrowser(page, spread, photos, 'png', settings), server);
    expect(average).toBeLessThan(0.5);
    expect(visibleShare).toBeLessThan(0.002);

    /** Where the picture changes with dates on, relative to the bottom right corner of a photo. */
    const plain = await drawOnServer(spread, photos);
    const [withDates, without] = await Promise.all([server, plain].map((image) => sharp(image).flatten().removeAlpha().raw().toBuffer()));
    const findDate = ([left, top, width, height]: Box) => {
      const right = Math.round((left + width) * WIDTH);
      const bottom = Math.round((top + height) * HEIGHT);
      let [minX, minY, maxX, maxY] = [Infinity, Infinity, -1, -1];
      for (let y = Math.round(top * HEIGHT); y < bottom; y++) {
        for (let x = Math.round(left * WIDTH); x < right; x++) {
          const index = (y * WIDTH + x) * 3;
          if (Math.abs(withDates[index] - without[index]) < 40) continue;
          [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
        }
      }
      return maxX < 0 ? null : { width: maxX - minX, height: maxY - minY, right: right - maxX, bottom: bottom - maxY };
    };
    const [small, large, crop, atEdge] = boxes.map((box) => findDate(box)!);
    for (const date of [small, large, crop, atEdge]) {
      // At 300 pixels per inch: less than half an inch wide, and about 1.5 mm high.
      expect(date.width).toBeGreaterThan(100);
      expect(date.width).toBeLessThan(150);
      expect(date.height).toBeLessThan(26);
      expect(Math.abs(date.width - small.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(date.height - small.height)).toBeLessThanOrEqual(2);
    }
    for (const date of [small, large, crop]) {
      expect(date.right).toBeLessThan(22);
      expect(date.bottom).toBeLessThan(22);
    }
    // Away from the fold and from where the page is trimmed.
    expect(atEdge.right).toBeGreaterThan(65);
    expect(atEdge.bottom).toBeGreaterThan(65);
    expect(findDate([0.8, 0.05, 0.15, 0.3])).toBeNull();
    expect(findDate([0.8, 0.5, 0.04, 0.3])).toBeNull();
  });

  test('a photo too large to decode in full', async ({ appPage: page }) => {
    const file = await drawPhoto(9000, 6000).withMetadata({ orientation: 6 }).jpeg({ quality: 80 }).toBuffer();
    const photos = { large: { id: `sha256-${createHash('sha256').update(file).digest('hex')}`, file } } as unknown as Photos;
    const spread: Spread = { id: 'large', versionId: '1', background: '#f4efe6', elements: [image(photos.large.id, [0.1, 0.05, 0.6, 0.9])] };
    const { average, visibleShare } = await compare(await drawInBrowser(page, spread, photos), await drawOnServer(spread, photos));
    expect(average).toBeLessThan(0.5);
    expect(visibleShare).toBeLessThan(0.002);
  });

  for (const { name, faces, words } of [
    { name: 'every Latin font file', faces: FACES, words: undefined },
    { name: 'every Chinese font file', faces: CHINESE_FACES, words: '宝宝的第一个生日，Happy 2026！' },
    { name: 'emoji and Chinese characters that Latin fonts lack', faces: FACES, words: FALLBACK_WORDS },
    { name: 'emoji and Chinese characters that Chinese fonts lack', faces: CHINESE_FACES, words: FALLBACK_WORDS },
  ]) test(name, async ({ appPage: page }) => {
    const browser = await drawInBrowser(page, createTextSpread(faces, words), {} as Photos);
    const server = await drawOnServer(createTextSpread(faces, words), {} as Photos);
    if (process.env.SHOT) {
      await writeFile(`${process.env.SHOT}/${name.replaceAll(' ', '-')}-browser.png`, browser);
      await writeFile(`${process.env.SHOT}/${name.replaceAll(' ', '-')}-server.png`, server);
    }
    // Regular instead of bold, and the other way round. Fallback fonts have one style, so there an emoji is missing.
    const wrong = words === FALLBACK_WORDS
      ? createTextSpread(faces, words.replace('🎂', ''))
      : createTextSpread(faces.map((_, index) => faces[index ^ 1]), words);
    const different = await drawOnServer(wrong, {} as Photos);
    for (const [index, face] of faces.entries()) {
      const [left, top, width, height] = lineBox(index);
      const region = {
        left: Math.round(left * WIDTH), top: Math.round(top * HEIGHT), width: Math.round(width * WIDTH), height: Math.round(height * HEIGHT),
      };
      const same = await compare(browser, server, region);
      expect(same.average, face.file).toBeLessThan(4);
      expect(same.visibleShare, face.file).toBeLessThan(0.05);
      expect((await compare(browser, different, region)).visibleShare, face.file).toBeGreaterThan(0.1);
    }
  });

  test('the app knows which characters no font has', () => {
    const find = (words: string, fontFamily: string) => findUnsupportedCharacters({ runs: [{ text: words }], defaultStyle: { fontFamily } });
    for (const { cssValue } of FONT_FAMILIES) {
      expect(find(`${FALLBACK_WORDS}\n寶寶的生日，我們愛你們 ひらがな ©`, cssValue), cssValue).toEqual([]);
      expect(find('Hi 한글 한', cssValue), cssValue).toEqual(['한', '글']);
    }
  });

  test('JPEG files', async ({ appPage: page }) => {
    const photos = await createPhotos();
    const spread = { ...createPhotoSpread(photos), background: undefined };
    const browser = await drawInBrowser(page, spread, photos, 'jpeg');
    const server = await drawOnServer(spread, photos, 'jpeg');
    expect((await compare(browser, server)).average).toBeLessThan(1);
    expect(server.length / browser.length).toBeGreaterThan(0.7);
    expect(server.length / browser.length).toBeLessThan(1.4);
  });
});
