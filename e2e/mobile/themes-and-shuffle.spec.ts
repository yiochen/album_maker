import type { Page } from 'playwright/test';
import { getShuffledLayout, matchPhotosToFrames } from '../../src/services/layoutShuffle';
import { getLayouts } from '../../src/services/layoutChoices';
import { createDesignElements } from '../../src/services/templateLayout';
import { designedTemplates } from '../../src/templates/designedTemplates';
import type { AlbumSettings } from '../../src/types';
import { COLOR_THEMES, getRecoloredElements } from '../../src/utils/colorThemes';
import { expect, getAssetIds, getElements, makePage, openSpread, readCanvasColor, reloadAfterSave, test, waitUntilStill } from './fixtures';

const settings: AlbumSettings = { pageWidth: 8, pageHeight: 10, unit: 'inch', isSquare: false, maxPages: 100 };

const getLuminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const getContrast = (a: string, b: string) => {
  const [light, dark] = [getLuminance(a), getLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

async function pickTheme(page: Page, id: string): Promise<void> {
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-color-theme').tap();
  await page.getByTestId(`color-theme-${id}`).tap();
  await expect(page.getByTestId(`color-theme-${id}`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('mobile-theme-sheet-close').tap();
  await expect(page.getByTestId('mobile-theme-sheet')).toHaveCount(0);
}

const openFirstSpread = async (page: Page) => {
  await openSpread(page, 0);
  await waitUntilStill(page.getByTestId('mobile-current-spread'));
};
const NAVY = [34, 48, 74];
const FOREST_PANEL = [47, 74, 58];

test.describe('Color themes', () => {
  test('text can be read in every theme', () => {
    for (const { id, colors } of COLOR_THEMES) {
      for (const text of [colors.ink, colors.detail]) {
        for (const behind of [colors.paper, colors.tint, '#ffffff']) {
          expect(getContrast(text, behind), `${id}: ${text} on ${behind}`).toBeGreaterThan(4.5);
        }
      }
      for (const text of [colors.onPanel, colors.panelDetail]) {
        expect(getContrast(text, colors.panel), `${id}: ${text} on the panel`).toBeGreaterThan(4.5);
      }
    }
  });

  test('a design made in a theme is the same as one that got it later, and can go back', () => {
    const simplify = (elements: ReturnType<typeof createDesignElements>) => elements.map(({ content, themeColor }) => (
      { content: { ...content, sourceImageId: undefined }, themeColor }
    ));
    for (const template of designedTemplates) {
      const own = createDesignElements(template, settings, 'left');
      const recolor = (elements: typeof own, from?: string, to?: string) => {
        const changed = new Map(getRecoloredElements(elements, from, to).map((element) => [element.id, element]));
        return elements.map((element) => changed.get(element.id) ?? element);
      };
      const themed = recolor(own, undefined, 'forest');
      expect(simplify(themed), template.id).toEqual(simplify(createDesignElements(template, { ...settings, colorTheme: 'forest' }, 'left')));
      expect(recolor(recolor(themed, 'forest', 'berry'), 'berry', undefined), template.id).toEqual(own);
    }
  });

  test('a theme colors pages from before and new ones, in one undo step', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'cover-moon');
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual(NAVY);
    await page.getByTestId('mobile-back').tap();

    await pickTheme(page, 'forest');
    await reloadAfterSave(page, '"colorTheme":"forest"');
    await page.getByTestId('mobile-menu').tap();
    await expect(page.getByTestId('mobile-color-theme')).toContainText('Forest');
    await page.getByTestId('mobile-menu-sheet-close').tap();
    await openFirstSpread(page);
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual(FOREST_PANEL);

    await page.getByTestId('mobile-tool-layout').tap();
    await page.getByTestId('mobile-layout-covers').tap();
    await page.getByTestId('mobile-layout-cover-linen').tap();
    await expect.poll(async () => (await getElements(page, 'shape')).length).toBe(2);
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual(FOREST_PANEL);
    await page.getByTestId('mobile-layout-sheet-close').tap();
    await page.getByTestId('mobile-back').tap();

    await pickTheme(page, 'original');
    await openFirstSpread(page);
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual([127, 144, 121]);
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual(FOREST_PANEL);
  });

  test('a color picked by hand stays', () => {
    const linen = designedTemplates.find(({ id }) => id === 'cover-linen')!;
    const [paper, ...others] = createDesignElements(linen, settings, 'left');
    if (paper.type !== 'shape') throw new Error('The paper comes first');
    const pink = { ...paper, content: { ...paper.content, fill: '#ff00ff' } };
    const changed = getRecoloredElements([pink, ...others], undefined, 'coast');
    expect(changed.map(({ id }) => id)).not.toContain(paper.id);
    expect(changed.length).toBeGreaterThan(0);
  });
});

test.describe('Shuffle', () => {
  test('photos go to frames of their shape, and otherwise keep their order', () => {
    expect(matchPhotosToFrames([1.5, 0.67], [0.7, 1.4]).order).toEqual([1, 0]);
    expect(matchPhotosToFrames([1.5, 1.5, 1.5], [1.5, 1.5, 1.5])).toEqual({ order: [0, 1, 2], crop: 0 });
    expect(matchPhotosToFrames([], [])).toEqual({ order: [], crop: 0 });
  });

  test('shows every layout before one comes back, and never the current one', () => {
    const layouts = getLayouts(2, settings);
    const start = createDesignElements(designedTemplates.find(({ id }) => id === 'art-two-arches')!, settings, 'left');
    const seen = new Set<string>();
    for (;;) {
      const next = getShuffledLayout(start, settings, 'left', seen)!;
      if (seen.has(next.template.id)) break;
      seen.add(next.template.id);
    }
    expect([...seen].sort()).toEqual(layouts.map(({ id }) => id).filter((id) => id !== 'art-two-arches').sort());
    expect(getShuffledLayout([], settings, 'left', new Set())).toBeNull();
  });

  test('changes the layout, keeps the photos, and can be undone', async ({ mobilePage: page }) => {
    await makePage(page, [0, 6, 12], 'three-image-full-bleed-right-stack');
    const before = await getElements(page, 'image');
    const assets = (await getAssetIds(page)).sort();
    /** The same photos in the same order may only have moved. */
    const readPlaces = () => page.getByTestId('mobile-element').evaluateAll((nodes) => JSON.stringify(nodes.map((node) => {
      const { left, top, width, height } = (node as HTMLElement).style;
      return [(node as HTMLElement).dataset.elementId, left, top, width, height];
    })));
    await page.getByTestId('mobile-tool-layout').tap();
    for (let round = 0; round < 3; round++) {
      const last = await readPlaces();
      await page.getByTestId('mobile-layout-shuffle').tap();
      await expect.poll(readPlaces).not.toBe(last);
      expect((await getAssetIds(page)).sort()).toEqual(assets);
    }
    for (let round = 0; round < 3; round++) await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => getElements(page, 'image')).toEqual(before);
  });

  test('a cover becomes another cover', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'cover-full-photo');
    const texts = async () => (await getElements(page, 'text')).length;
    await page.getByTestId('mobile-tool-layout').tap();
    for (let round = 0; round < 5; round++) {
      const last = JSON.stringify(await getElements(page));
      await page.getByTestId('mobile-layout-shuffle').tap();
      await expect.poll(async () => JSON.stringify(await getElements(page))).not.toBe(last);
      expect(await texts()).toBe(2);
    }
  });

  test('has nothing to do on a blank page', async ({ mobilePage: page }) => {
    await openFirstSpread(page);
    await page.getByTestId('mobile-tool-layout').tap();
    await expect(page.getByTestId('mobile-layout-shuffle')).toBeDisabled();
  });
});
