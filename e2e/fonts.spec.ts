import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import type { Page } from 'playwright/test';
import { expect, openNonImagePanel, test } from './fixtures';

// Relative to the repository root, where Playwright runs.
const OLD_CAPTIONS = 'e2e/data/system-font-captions.json';
const DB_NAME = 'AlbumEditorDB-v1';
const FONTS = [
  { id: 'inter', label: 'Inter', cssValue: 'Inter, sans-serif', file: 'inter/Inter' },
  { id: 'arimo', label: 'Arimo', cssValue: 'Arimo, sans-serif', file: 'arimo/Arimo' },
  { id: 'tinos', label: 'Tinos', cssValue: 'Tinos, serif', file: 'tinos/Tinos' },
  { id: 'cousine', label: 'Cousine', cssValue: 'Cousine, monospace', file: 'cousine/Cousine' },
  { id: 'gelasio', label: 'Gelasio', cssValue: 'Gelasio, serif', file: 'gelasio/Gelasio' },
  { id: 'playfair-display', label: 'Playfair Display', cssValue: 'Playfair Display, serif', file: 'playfair-display/PlayfairDisplay' },
  { id: 'lora', label: 'Lora', cssValue: 'Lora, serif', file: 'lora/Lora' },
  { id: 'dancing-script', label: 'Dancing Script', cssValue: 'Dancing Script, cursive', file: 'dancing-script/DancingScript' },
  { id: 'caveat', label: 'Caveat', cssValue: 'Caveat, cursive', file: 'caveat/Caveat' },
];

interface Run { text: string; x?: number; baselineY?: number; style?: Record<string, unknown> }
interface TextElement {
  id: string;
  type: 'text';
  rotation: number;
  box: { x1: number; y1: number; x2: number; y2: number };
  content: { runs: Run[]; defaultStyle: Record<string, unknown> & { fontFamily: string; fontSize: number }; textAlign: string; lineHeight: number };
}

const textElement = (id: string, fontFamily: string, runs: Run[], box: number[], style = {}): TextElement => ({
  id,
  type: 'text',
  rotation: 0,
  box: { x1: box[0], y1: box[1], x2: box[2], y2: box[3] },
  content: {
    runs,
    defaultStyle: { fontFamily, fontSize: 24, fontWeight: 'normal', fontStyle: 'normal', fill: '#000000', underline: false, ...style },
    textAlign: 'left',
    lineHeight: 1.2,
  },
});

/** One line of text per font, one below the other. */
const oneTextPerFont = () => FONTS.map((font, index) => textElement(
  font.id, font.cssValue, [{ text: 'Hamburgefonstiv 0123', x: 0, baselineY: 26 }], [0.05, 0.02 + index * 0.1, 0.45, 0.1 + index * 0.1],
));

/** Saves an album as the current one and starts the app with it. */
async function openAlbum(page: Page, elements: TextElement[]): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('album-editor')).toBeVisible();
  await page.evaluate(async ({ name, elements }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const album = {
      id: 'fonts',
      name: 'fonts',
      settings: { pageWidth: 8, pageHeight: 10, unit: 'inch', isSquare: false, maxPages: 40 },
      createdAt: 1,
      updatedAt: 1,
      spreads: [{ id: 'spread', versionId: 'old-version', elements, background: '#ffffff' }],
      imagePool: [],
    };
    const tx = db.transaction(['albums', 'settings'], 'readwrite');
    tx.objectStore('albums').put({ id: album.id, name: album.name, lastModified: 1, data: JSON.stringify(album) });
    tx.objectStore('settings').put({ key: 'currentAlbumId', value: album.id });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { name: DB_NAME, elements });
  await page.reload();
  await expect(page.getByTestId('album-editor')).toBeVisible();
  await expect.poll(() => canvasTextIds(page)).toEqual(elements.map(({ id }) => id));
}

/** Text elements the canvas is showing, without those that wait for their font. */
const canvasTextIds = (page: Page): Promise<string[]> => page.evaluate(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const objects = (window as any).__FABRIC_CANVAS__?.getObjects() ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return objects.filter((object: any) => object.pageElement?.type === 'text' && !object.isWaitingForFont)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((object: any) => object.pageElement.id);
});

async function readTexts(page: Page): Promise<TextElement[]> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    const record = await new Promise<{ data: string }>((resolve) => {
      const request = db.transaction('albums').objectStore('albums').get('fonts');
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return JSON.parse(record.data).spreads[0].elements;
  }, DB_NAME);
}

/** The text of each line, from top to bottom. */
function getLines(runs: Run[]): string[] {
  const lines: string[] = [];
  runs.forEach((run, index) => {
    // Bold and italic runs can sit a fraction of a point apart on the same line.
    const isNewLine = index === 0 || Math.abs((run.baselineY ?? 0) - (runs[index - 1].baselineY ?? 0)) > 3;
    if (isNewLine) lines.push(run.text);
    else lines[lines.length - 1] += run.text;
  });
  return lines.map((line) => line.trim());
}

const measure = (page: Page, element: TextElement): Promise<Run[]> => page.evaluate(async ({ content, box }) => {
  const path = '/src/services/textLayoutMeasurementService.ts';
  const { getTextLayoutMeasurementService } = await import(/* @vite-ignore */ path);
  return getTextLayoutMeasurementService().measureRuns({
    content, boxWidthPx: (box.x2 - box.x1) * 1536, boxHeightPx: (box.y2 - box.y1) * 960,
  });
}, element);

const addText = async (page: Page, text: string): Promise<void> => {
  await page.getByRole('button', { name: 'Text' }).click();
  await expect(page.getByTestId('text-editing-toolbar')).toBeVisible();
  await page.keyboard.type(text);
};

async function pickFont(page: Page, id: string): Promise<void> {
  await page.getByTestId('text-font-trigger').click();
  await page.getByTestId(`text-font-option-${id}`).click();
}

/** Ends editing and returns the first text of the open spread. */
async function finishText(page: Page): Promise<TextElement> {
  return page.evaluate(async () => {
    const [ui, albums] = ['/src/states/uiStore.ts', '/src/states/albumStore.ts'];
    const { useUIStore } = await import(/* @vite-ignore */ ui);
    const { useAlbumStore } = await import(/* @vite-ignore */ albums);
    const getText = () => useAlbumStore.getState().album.spreads[0].elements[0];
    const before = getText();
    useUIStore.getState().setEditingTextElementId(null);
    while (getText() === before) await new Promise((resolve) => setTimeout(resolve, 20));
    return getText();
  });
}

test.describe('Fonts', () => {
  test('offers the bundled fonts, each shown in itself, and loads nothing from Google', async ({ appPage: page }) => {
    const external: string[] = [];
    page.context().on('request', (request) => {
      if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) external.push(request.url());
    });
    await page.reload();
    await addText(page, 'Hello');
    await page.getByTestId('text-font-trigger').click();
    const options = page.getByTestId('text-font-menu').getByRole('button');
    await expect(options).toHaveText(FONTS.map(({ label }) => label));
    for (const [index, font] of FONTS.entries()) {
      await expect(options.nth(index)).toHaveCSS('font-family', new RegExp(font.label));
    }
    await expect.poll(() => page.evaluate((labels) => labels.filter((label) => (
      ![...document.fonts].some((face) => face.family.replace(/"/g, '') === label && face.status === 'loaded')
    )), FONTS.map(({ label }) => label))).toEqual([]);
    expect(external).toEqual([]);
  });

  test('draws every font on the canvas with the bundled files', async ({ page }) => {
    await openAlbum(page, oneTextPerFont());
    for (const font of FONTS) {
      const ttf = Array.from(await readFile(`fonts/${font.file}-Regular.ttf`));
      const difference = await page.evaluate(async ({ id, ttf }) => {
        const face = new FontFace(`reference-${id}`, new Uint8Array(ttf));
        document.fonts.add(await face.load());
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const object = (window as any).__FABRIC_CANVAS__.getObjects().find((item: any) => item.data?.id === id);
        const draw = (render: (ctx: CanvasRenderingContext2D) => void) => {
          const canvas = document.createElement('canvas');
          canvas.width = 600;
          canvas.height = 70;
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          render(ctx);
          return ctx.getImageData(0, 0, 600, 70).data;
        };
        const actual = draw((ctx) => {
          ctx.translate(object.width / 2, object.height / 2);
          object._render(ctx);
        });
        const expected = draw((ctx) => {
          ctx.textRendering = 'geometricPrecision';
          ctx.font = `32px reference-${id}`;
          ctx.fillText('Hamburgefonstiv 0123', 0, 26 * 96 / 72);
        });
        const ink = expected.reduce((sum, value, index) => (index % 4 === 3 ? sum + value : sum), 0);
        const changed = expected.reduce((sum, value, index) => (index % 4 === 3 ? sum + Math.abs(value - actual[index]) : sum), 0);
        return { ink, share: changed / ink };
      }, { id: font.id, ttf });
      expect(difference.ink, font.label).toBeGreaterThan(10_000);
      expect(difference.share, font.label).toBeLessThan(0.02);
    }
  });

  test('italic is off for fonts without it, and picking one drops it', async ({ appPage: page }) => {
    await addText(page, 'Hello');
    await page.keyboard.press('ControlOrMeta+a');
    await page.getByTestId('text-bold-btn').click();
    await page.getByTestId('text-italic-btn').click();
    await expect(page.getByTestId('tiptap-text-editor').locator('em')).toHaveText('Hello');
    for (const id of ['dancing-script', 'caveat']) {
      await pickFont(page, id);
      await expect(page.getByTestId('text-italic-btn')).toBeDisabled();
      await expect(page.getByTestId('text-bold-btn')).toBeEnabled();
      await expect(page.getByTestId('tiptap-text-editor').locator('em')).toHaveCount(0);
      await expect(page.getByTestId('tiptap-text-editor').locator('strong')).toHaveText('Hello');
    }
    await pickFont(page, 'lora');
    await expect(page.getByTestId('text-italic-btn')).toBeEnabled();
  });

  test('moves old albums to the bundled fonts with the same line breaks', async ({ page }) => {
    // Laid out by the release before bundled fonts, on a Mac that has all of these fonts.
    const captions = JSON.parse(await readFile(OLD_CAPTIONS, 'utf8')) as TextElement[];
    await openAlbum(page, captions);
    const migrated = await readTexts(page);
    expect(migrated.map(({ content }) => content.defaultStyle.fontFamily)).toEqual([
      'Arimo, sans-serif', 'Arimo, sans-serif', 'Gelasio, serif', 'Tinos, serif', 'Cousine, monospace', 'Inter, sans-serif',
    ]);
    for (const [index, element] of migrated.entries()) {
      const { runs } = captions[index].content;
      expect(element.content.runs, element.id).toEqual(runs);
      // Editing the caption lays it out again.
      const measured = await measure(page, element);
      expect(getLines(measured), element.id).toEqual(getLines(runs));
      expect(Math.abs(measured[0].baselineY! - runs[0].baselineY!), element.id).toBeLessThan(0.75);
    }

    await page.reload();
    await expect(page.getByTestId('album-editor')).toBeVisible();
    expect(await readTexts(page)).toEqual(migrated);
  });

  test('lays an old caption out again when its lines no longer fit', async ({ page }) => {
    const caption = 'A caption from a phone that had no Georgia and used something narrower instead';
    // The whole caption on one line, much wider than its box.
    const old = textElement('phone', 'Georgia, serif', [{ text: caption, x: 0, baselineY: 22 }], [0.1, 0.1, 0.4, 0.2]);
    const unknown = textElement('unknown', 'Papyrus, fantasy', [{ text: 'Short', x: 0, baselineY: 22 }], [0.6, 0.1, 0.9, 0.2]);
    await openAlbum(page, [old, unknown]);
    const [refitted, renamed] = await readTexts(page);
    expect(getLines(refitted.content.runs).length).toBeGreaterThan(1);
    expect(getLines(refitted.content.runs).join(' ')).toBe(caption);
    expect(renamed.content.defaultStyle.fontFamily).toBe('Inter, sans-serif');
    expect(renamed.content.runs).toEqual(unknown.content.runs);
  });

  test('never measures text before its font has loaded', async ({ appPage: page }) => {
    const long = 'Script letters are far narrower than those of any fallback font a browser would use in the meantime';
    const element = textElement('new', 'Dancing Script, cursive', [{ text: long }], [0.1, 0.1, 0.35, 0.3]);
    const isLoaded = () => page.evaluate(() => [...document.fonts].some(
      (face) => face.family.includes('Dancing Script') && face.status === 'loaded',
    ));
    expect(await isLoaded()).toBe(false);
    const first = await measure(page, element);
    expect(await isLoaded()).toBe(true);
    expect(first).toEqual(await measure(page, element));
  });

  test('a caption gets the same layout at every zoom', async ({ appPage: page }) => {
    await addText(page, 'Same place everywhere');
    const saved = await finishText(page);
    const zoom = await page.locator('.zoom-display').textContent();
    expect(zoom).not.toBe('100%');
    const [measured] = await measure(page, saved);
    expect(saved.content.runs[0].baselineY!).toBeCloseTo(measured.baselineY!, 0);
  });

  test('a font picked just before closing is measured with that font', async ({ appPage: page }) => {
    await addText(page, 'Picked at the very last moment, and long enough to break into several lines of text');
    await page.keyboard.press('ControlOrMeta+a');
    await pickFont(page, 'playfair-display');
    const saved = await finishText(page);
    expect(saved.content.runs[0].style?.fontFamily).toBe('Playfair Display, serif');
    expect(getLines(saved.content.runs)).toEqual(getLines(await measure(page, saved)));
  });

  test('fonts nobody has used yet can be picked offline', async ({ appPage: page }) => {
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('fonts-v1')).keys()).length), { timeout: 20_000 })
      .toBe(34);
    await addText(page, 'Offline');
    await page.context().setOffline(true);
    await page.keyboard.press('ControlOrMeta+a');
    await pickFont(page, 'caveat');
    await expect.poll(() => page.evaluate(() => [...document.fonts].some(
      (face) => face.family === 'Caveat' && face.status === 'loaded',
    ))).toBe(true);
  });

  test('export and thumbnails use the fonts of the editor', async ({ page }) => {
    await openAlbum(page, oneTextPerFont());
    /** Where the ink of each text starts and ends, and how much there is, in canvas pixels. */
    const getInk = (source: { bytes?: number[]; url?: string }) => page.evaluate(async ({ source, count }) => {
      const canvas = new OffscreenCanvas(1536, 960);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 1536, 960);
      if (source.bytes || source.url) {
        const blob = source.bytes ? new Blob([new Uint8Array(source.bytes)]) : await (await fetch(source.url!)).blob();
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(await createImageBitmap(blob), 0, 0, 1536, 960);
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ctx.drawImage((window as any).__FABRIC_CANVAS__.lowerCanvasEl, 0, 0, 1536, 960);
      }
      return Array.from({ length: count }, (_, index) => {
        const top = Math.round((0.02 + index * 0.1) * 960);
        const { data } = ctx.getImageData(60, top, 640, 76);
        // The editor shows plain paper in light gray.
        const paper = data[0];
        const columns = Array.from({ length: 640 }, (_, x) => Array.from({ length: 76 }, (_, y) => (
          Math.max(0, 255 * (1 - data[(y * 640 + x) * 4] / paper))
        )).reduce((sum, value) => sum + value, 0));
        const inked = columns.flatMap((sum, x) => (sum > 300 ? [x] : []));
        return { left: inked[0], right: inked[inked.length - 1], amount: columns.reduce((sum, value) => sum + value, 0) };
      });
    }, { source, count: FONTS.length });
    // Different fonts end at different places. This also waits until the canvas is painted.
    await expect.poll(async () => new Set((await getInk({})).map(({ right }) => right)).size).toBeGreaterThan(6);
    const editor = await getInk({});

    const expectSameInk = (actual: typeof editor, tolerance: number, amountTolerance: number) => actual.forEach((ink, index) => {
      const { label } = FONTS[index];
      expect(Math.abs(ink.left - editor[index].left), label).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(ink.right - editor[index].right), label).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(ink.amount / editor[index].amount - 1), label).toBeLessThan(amountTolerance);
    });
    // A thumbnail pixel covers four canvas pixels, with JPEG noise around them.
    expectSameInk(await getInk({ url: '/__local__/spreadThumbnails/fonts/spread/old-version' }), 10, 0.3);

    await openNonImagePanel(page, 'navigator');
    await page.getByTestId('export-album-button').click();
    await page.getByText('Each Spread', { exact: true }).click();
    await page.getByRole('button', { name: 'PNG' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Generate Export (1)' }).click();
    const zip = await JSZip.loadAsync(await readFile(await (await downloadPromise).path()));
    const [png] = Object.values(zip.files);
    expectSameInk(await getInk({ bytes: Array.from(await png.async('nodebuffer')) }), 2, 0.1);
  });
});
