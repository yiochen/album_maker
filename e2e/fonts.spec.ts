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
const CHINESE_FONTS = [
  { id: 'lxgw-marker-gothic', label: '漫黑', family: 'LXGW Marker Gothic', cssValue: 'LXGW Marker Gothic, sans-serif' },
  { id: 'lxgw-wenkai', label: '文楷', family: 'LXGW WenKai TC', cssValue: 'LXGW WenKai TC, serif' },
  { id: 'wdxl-lubrifont', label: '滑油字', family: 'WDXL Lubrifont SC', cssValue: 'WDXL Lubrifont SC, sans-serif' },
  { id: 'zcool-kuaile', label: '快乐体', family: 'ZCOOL KuaiLe', cssValue: 'ZCOOL KuaiLe, sans-serif' },
  { id: 'zcool-xiaowei', label: '小薇体', family: 'ZCOOL XiaoWei', cssValue: 'ZCOOL XiaoWei, serif' },
  { id: 'long-cang', label: '龙藏体', family: 'Long Cang', cssValue: 'Long Cang, cursive' },
  { id: 'ma-shan-zheng', label: '马善政楷书', family: 'Ma Shan Zheng', cssValue: 'Ma Shan Zheng, cursive' },
  { id: 'zhi-mang-xing', label: '志莽行书', family: 'Zhi Mang Xing', cssValue: 'Zhi Mang Xing, cursive' },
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
    await expect(options).toHaveText([
      ...[...FONTS, ...CHINESE_FONTS.slice(0, 3)].map(({ label }) => label),
      ...CHINESE_FONTS.slice(3).map(({ label }) => `${label}Simplified only`),
    ]);
    for (const [index, font] of FONTS.entries()) {
      await expect(options.nth(index).locator('span')).toHaveCSS('font-family', new RegExp(font.label));
    }
    await expect.poll(() => page.evaluate((labels) => labels.filter((label) => (
      ![...document.fonts].some((face) => face.family.replace(/"/g, '') === label && face.status === 'loaded')
    )), FONTS.map(({ label }) => label))).toEqual([]);
    expect(external).toEqual([]);
  });

  test('the font list stays inside the canvas area, wherever the text is', async ({ appPage: page }) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    await addText(page, 'Hello');
    await page.getByTestId('text-font-trigger').click();
    const area = await page.getByTestId('text-editing-toolbar').evaluate((el) => {
      const { top, bottom } = (el as HTMLElement).offsetParent!.getBoundingClientRect();
      return { top, bottom };
    });
    const menu = (await page.getByTestId('text-font-menu').boundingBox())!;
    expect(menu.height).toBeGreaterThan(100);
    expect(menu.y).toBeGreaterThanOrEqual(area.top);
    expect(menu.y + menu.height).toBeLessThanOrEqual(area.bottom);
    await page.getByTestId('text-font-option-zhi-mang-xing').click();
    await expect(page.getByTestId('text-font-menu')).toHaveCount(0);
    await page.getByTestId('text-font-trigger').click();
    await expect(page.getByTestId('text-font-option-zhi-mang-xing')).toBeInViewport();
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

  test('new text starts in the font last picked for a whole text of the album', async ({ appPage: page }) => {
    const trigger = page.getByTestId('text-font-trigger');
    const close = async () => {
      await page.getByTestId('canvas-layer').click({ position: { x: 10, y: 10 }, force: true });
      await expect(page.getByTestId('text-editing-toolbar')).toHaveCount(0);
    };
    await addText(page, 'one two');
    await expect(trigger).toContainText('Inter');
    // With only the cursor in the text, the font is for what is typed next.
    await pickFont(page, 'caveat');
    await close();
    await addText(page, 'three');
    await expect(trigger).toContainText('Inter');
    await page.keyboard.press('ControlOrMeta+a');
    await pickFont(page, 'lora');
    await close();
    await addText(page, 'four');
    await expect(trigger).toContainText('Lora');
    // Picked before typing.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await pickFont(page, 'tinos');
    await page.keyboard.type('five');
    await close();
    await addText(page, 'six');
    await expect(trigger).toContainText('Tinos');
  });

  test('fonts nobody has used yet can be picked offline', async ({ appPage: page }) => {
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('fonts-v1')).keys()).length), { timeout: 20_000 })
      .toBe(34 + CHINESE_FONTS.length);
    await addText(page, 'Offline');
    await page.context().setOffline(true);
    await page.keyboard.press('ControlOrMeta+a');
    await pickFont(page, 'caveat');
    await expect.poll(() => page.evaluate(() => [...document.fonts].some(
      (face) => face.family === 'Caveat' && face.status === 'loaded',
    ))).toBe(true);
  });

  test('Chinese fonts are only downloaded when they are picked', async ({ appPage: page }) => {
    const downloads: string[] = [];
    page.context().on('request', (request) => {
      if (/\/zh\/.*-Regular/.test(request.url())) downloads.push(request.url());
    });
    await page.reload();
    await addText(page, '');
    await page.getByTestId('text-font-trigger').click();
    // The names are shown in their fonts.
    await expect.poll(() => page.evaluate((families) => families.filter((family) => (
      ![...document.fonts].some((face) => face.family.replace(/"/g, '') === `${family} Preview` && face.status === 'loaded')
    )), CHINESE_FONTS.map(({ family }) => family))).toEqual([]);
    await page.waitForTimeout(500);
    expect(downloads).toEqual([]);
    await page.getByTestId('text-font-option-zcool-kuaile').click();
    await expect.poll(() => new Set(downloads).size).toBe(1);
    await expect(page.getByTestId('text-font-trigger')).toContainText('快乐体');
    await expect(page.getByTestId('text-font-trigger')).not.toContainText('Loading');
    await expect(page.getByTestId('text-bold-btn')).toBeDisabled();
    await expect(page.getByTestId('text-italic-btn')).toBeDisabled();
  });

  test('emoji and Chinese characters in a Latin font use the fonts of the app, which load when needed', async ({ appPage: page }) => {
    const downloads = new Set<string>();
    page.context().on('request', (request) => {
      const file = /(emoji|zh)\/.*-Regular/.exec(request.url());
      if (file) downloads.add(file[1]);
    });
    await page.reload();
    await addText(page, 'Just 26 letters & “quotes” – #1, 100% © 2026… ');
    await page.keyboard.press('ControlOrMeta+a');
    for (const id of ['caveat', 'dancing-script', 'inter']) await pickFont(page, id);
    await page.keyboard.press('End');
    await page.waitForTimeout(500);
    expect([...downloads]).toEqual([]);

    await page.keyboard.insertText('🎂🍓');
    await expect.poll(() => [...downloads]).toEqual(['emoji']);
    await page.keyboard.insertText('玩水的和果一起去，宝宝的第一个生日，我们一家人去海边看日出');
    await expect.poll(() => [...downloads]).toEqual(['emoji', 'zh']);
    await expect(page.getByTestId('text-unsupported')).toHaveCount(0);

    const saved = await finishText(page);
    const words = saved.content.runs.map(({ text }) => text).join('');
    expect(words).toContain('🎂🍓玩水的和果一起去');
    expect(words).toContain('看日出');
    // Albums keep only the font that was picked.
    expect(JSON.stringify(saved)).not.toContain('Album ');
    expect(getLines(await measure(page, saved))).toEqual(getLines(saved.content.runs));
    // The font of the device would be drawn if one of the app were missing.
    const widths = await page.evaluate(() => {
      const ctx = new OffscreenCanvas(10, 10).getContext('2d')!;
      return ['Inter, Album Emoji, Album Chinese', 'Album Emoji', 'Album Chinese'].map((stack) => {
        ctx.font = `100px ${stack}`;
        return [ctx.measureText('🎂').width, ctx.measureText('玩').width];
      });
    });
    expect(widths[0]).toEqual([widths[1][0], widths[2][1]]);
  });

  test('says which characters no font of the app has', async ({ appPage: page }) => {
    await addText(page, 'Hi 玩 ❤️ ');
    const warning = page.getByTestId('text-unsupported');
    await expect(warning).toHaveCount(0);
    await page.keyboard.insertText('한글');
    await expect(warning).toHaveText('No font for 한 글');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/warning.png` });
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(warning).toHaveCount(0);
  });

  test('a Chinese font that can not be downloaded says so, and works later', async ({ appPage: page }) => {
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('fonts-v1')).keys()).length), { timeout: 20_000 })
      .toBe(34 + CHINESE_FONTS.length);
    await addText(page, '生日快乐');
    await page.keyboard.press('ControlOrMeta+a');
    const setBroken = (isBroken: boolean) => page.evaluate(async (isBroken) => {
      const cache = await caches.open('fonts-v1');
      const url = new URL('/fonts/v1/zh/long-cang/LongCang-Regular.woff2', location.href).href;
      if (isBroken) await cache.put(url, new Response('', { status: 503 }));
      else await cache.delete(url);
    }, isBroken);
    await setBroken(true);
    await pickFont(page, 'long-cang');
    await expect(page.getByTestId('text-font-trigger')).toContainText('龙藏体 could not be loaded');
    await setBroken(false);
    await pickFont(page, 'inter');
    await pickFont(page, 'long-cang');
    await expect(page.getByTestId('text-font-trigger')).toHaveText(/^龙藏体/);
  });

  for (const { id, cssValue } of CHINESE_FONTS) {
    test(`Chinese text in ${id} is laid out the same when edited and measured`, async ({ appPage: page }) => {
      const words = '宝宝的第一个生日，我们一家人去海边看日出。Happy birthday 2026！大家都玩得很开心，明年还要再来。';
      await addText(page, '');
      // Typed with an input method, as Chinese is.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.imeSetComposition', { text: 'bao bao', selectionStart: 7, selectionEnd: 7 });
      await cdp.send('Input.insertText', { text: words });
      await expect(page.getByTestId('tiptap-text-editor')).toHaveText(words);
      await page.keyboard.press('ControlOrMeta+a');
      await pickFont(page, id);
      const saved = await finishText(page);
      expect(saved.content.runs[0].style?.fontFamily).toBe(cssValue);
      const lines = getLines(saved.content.runs);
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.join('').replace(/ /g, '')).toBe(words.replace(/ /g, ''));
      // Chinese punctuation never starts a line.
      expect(lines.filter((line) => /^[，。！]/.test(line))).toEqual([]);
      // The border of the editor takes 2 pixels of the screen from each side of the box.
      const zoom = parseInt((await page.locator('.zoom-display').textContent())!) / 100;
      const inside = { ...saved, box: { ...saved.box, x2: saved.box.x2 - 4 / zoom / 1536 } };
      const measured = await measure(page, inside);
      expect(getLines(measured)).toEqual(lines);
      expect(Math.abs(measured[0].baselineY! - saved.content.runs[0].baselineY!)).toBeLessThan(0.75);
      // The baseline is where the browser itself puts it.
      const { expected, actual } = await page.evaluate(({ family, size, first }) => {
        const host = document.createElement('div');
        host.style.cssText = `position:absolute;left:0;top:0;font:${size}pt/1.2 "${family}";white-space:nowrap`;
        host.innerHTML = '宝<span style="display:inline-block;width:0;height:0"></span>';
        document.body.append(host);
        const range = document.createRange();
        range.selectNodeContents(host.firstChild!);
        const baseline = host.querySelector('span')!.getBoundingClientRect().bottom;
        const result = { expected: (range.getBoundingClientRect().bottom - baseline) / (size * 96 / 72), actual: first };
        host.remove();
        return result;
      }, { family: cssValue.split(',')[0], size: 75, first: await page.evaluate(async (value) => {
        const path = '/src/utils/fonts.ts';
        return (await import(/* @vite-ignore */ path)).resolveFontFamily(value).descentEm;
      }, cssValue) });
      expect(Math.abs(expected - actual)).toBeLessThan(0.015);
    });
  }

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
