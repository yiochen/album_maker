import type { Page } from 'playwright/test';
import { countTemplateImageElements, createDesignElements, isElementOnSide } from '../../src/services/templateLayout';
import { designedTemplates } from '../../src/templates/designedTemplates';
import { elementLocator, expect, getAssetIds, getElements, makePage, readCanvasColor, tapElement, test, waitUntilStill } from './fixtures';

const boxOf = async (page: Page, id: string) => (await elementLocator(page, id).boundingBox())!;

async function chooseCover(page: Page, id: string): Promise<void> {
  if (await page.getByTestId('mobile-layout-sheet').count() === 0) await page.getByTestId('mobile-tool-layout').tap();
  await page.getByTestId('mobile-layout-covers').tap();
  await page.getByTestId(`mobile-layout-${id}`).tap();
}

async function writeInto(page: Page, elementId: string, words: string): Promise<void> {
  await tapElement(page, elementId);
  await expect(page.getByTestId('mobile-text-field')).toBeFocused();
  await page.keyboard.type(words);
  await page.getByTestId('mobile-text-sheet-close').tap();
  await expect(page.getByTestId('mobile-text-sheet')).toHaveCount(0);
}

test.describe('Designed layouts', () => {
  for (const [name, pageWidth, pageHeight] of [['portrait', 8, 10], ['square', 8, 8], ['landscape', 12, 8]] as const) {
    test(`stay on a ${name} page`, () => {
      for (const template of designedTemplates) {
        const elements = createDesignElements(template, { pageWidth, pageHeight }, 'right');
        for (const element of elements) {
          expect(isElementOnSide(element, 'right'), `${template.id}: ${element.type}`).toBe(true);
          // Turned text may start outside before it is turned.
          if (element.rotation) continue;
          expect(element.box.y1, template.id).toBeGreaterThanOrEqual(0);
          expect(element.box.y2, template.id).toBeLessThanOrEqual(1 + 1e-6);
        }
        expect(countTemplateImageElements(template)).toBeGreaterThan(0);
        if (template.isCover) {
          expect(countTemplateImageElements(template), template.id).toBe(1);
          expect(elements.map((el) => el.layoutSlot).filter((slot) => slot === 'title' || slot === 'subtitle')).toEqual(['title', 'subtitle']);
        }
      }
    });
  }

  test('a title moves through covers with the photo and leaves no decoration behind', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'cover-arch');
    const [asset] = await getAssetIds(page);
    const [title, subtitle] = await getElements(page, 'text');
    await writeInto(page, title.id, 'Summer by the Sea');
    await writeInto(page, subtitle.id, 'Lake Tahoe');

    await chooseCover(page, 'cover-moon');
    // Navy paper with the two texts and the photo, and nothing of the cover before.
    await expect.poll(() => readCanvasColor(page, 0.02, 0.98)).toEqual([34, 48, 74]);
    expect(await getAssetIds(page)).toEqual([asset]);
    expect((await getElements(page, 'text')).map(({ id }) => id)).toEqual([title.id, subtitle.id]);
    expect(await getElements(page, 'shape')).toHaveLength(8);
    await expect(elementLocator(page, title.id)).toHaveAttribute('aria-label', 'Summer by the Sea');

    // A plain layout takes the decoration away, and the light title stays readable.
    await page.getByTestId('mobile-layout-count-1').tap();
    await page.getByTestId('mobile-layout-one-image-gallery-border').tap();
    await expect.poll(() => getElements(page, 'shape')).toHaveLength(0);
    expect(await getAssetIds(page)).toEqual([asset]);
    expect((await getElements(page, 'text')).map(({ id }) => id)).toEqual(expect.arrayContaining([title.id, subtitle.id]));

    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => getElements(page, 'shape')).toHaveLength(8);
  });

  test('a long title gets smaller instead of covering the subtitle, unless a size is chosen', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'cover-linen');
    const [title, subtitle] = await getElements(page, 'text');
    await waitUntilStill(elementLocator(page, title.id));
    const before = await boxOf(page, title.id);

    await writeInto(page, title.id, 'Our Big Summer Holiday With All The Grandparents');
    await waitUntilStill(elementLocator(page, title.id));
    const after = await boxOf(page, title.id);
    expect(after.height).toBeCloseTo(before.height, 0);
    expect(after.y + after.height).toBeLessThan((await boxOf(page, subtitle.id)).y);

    await page.getByTestId('mobile-action-edit').tap();
    const size = Number(await page.getByTestId('mobile-text-size').inputValue());
    expect(size).toBeLessThan(40);
    await page.getByTestId('mobile-text-size').fill('60');
    await expect(page.getByTestId('mobile-text-size')).toHaveValue('60');
    await page.getByTestId('mobile-text-sheet-close').tap();
    await expect.poll(async () => (await boxOf(page, title.id)).height).toBeGreaterThan(before.height * 1.3);
  });

  test('text along the edge stays there when its page changes sides', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'cover-corner');
    const [, subtitle] = await getElements(page, 'text');
    const place = async () => {
      const [text, spread] = await Promise.all([boxOf(page, subtitle.id), page.getByTestId('mobile-current-spread').boundingBox()]);
      return (text.x + text.width / 2 - spread!.x) / spread!.width;
    };
    await waitUntilStill(elementLocator(page, subtitle.id));
    const before = await place();
    await page.getByTestId('mobile-tool-pages').tap();
    await page.getByTestId('mobile-pages-page-before').tap();
    await expect(elementLocator(page, subtitle.id)).toBeVisible();
    await expect.poll(place).toBeCloseTo(before + 0.5, 2);
  });

  test('the shape of a photo and the color of a shape can be changed', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    const [photo] = await getElements(page, 'image');
    const photoColor = await readCanvasColor(page, 0.005, 0.005);
    const middleColor = await readCanvasColor(page, 0.25, 0.3);
    await tapElement(page, photo.id);
    await page.getByTestId('mobile-action-style').tap();
    await page.getByTestId('mobile-shape-oval').tap();
    await expect.poll(() => readCanvasColor(page, 0.005, 0.005)).toEqual([255, 255, 255]);
    await expect.poll(() => readCanvasColor(page, 0.25, 0.3)).toEqual(middleColor);
    await page.getByTestId('mobile-shape-square').tap();
    await expect.poll(() => readCanvasColor(page, 0.005, 0.005)).toEqual(photoColor);
    await page.getByTestId('mobile-style-sheet-close').tap();

    await chooseCover(page, 'cover-linen');
    await page.getByTestId('mobile-layout-sheet-close').tap();
    await expect(page.getByTestId('mobile-layout-sheet')).toHaveCount(0);
    await waitUntilStill(page.getByTestId('mobile-current-spread'));
    const box = (await page.getByTestId('mobile-current-spread').boundingBox())!;
    await page.touchscreen.tap(box.x + box.width * 0.02, box.y + box.height * 0.05);
    await page.getByTestId('mobile-action-style').tap();
    await page.getByTestId('mobile-shape-color-22304a').tap();
    await expect.poll(() => readCanvasColor(page, 0.02, 0.05)).toEqual([34, 48, 74]);
  });
});
