import type { Page } from 'playwright/test';
import {
  addText, centerOf, elementLocator, expect, getElements, makePage, openSpread, reloadAfterSave, tapElement, test,
  touchDrag, waitUntilStill,
} from './fixtures';

const field = (page: Page) => page.getByTestId('mobile-text-field');
const texts = (page: Page) => getElements(page, 'text');

async function pickFont(page: Page, id: string): Promise<void> {
  await page.getByTestId('mobile-text-font').tap();
  await waitUntilStill(page.getByTestId('mobile-font-sheet'));
  await page.getByTestId(`mobile-text-font-${id}`).tap();
  await expect(page.getByTestId('mobile-font-sheet')).toHaveCount(0);
}

test.describe('Mobile text', () => {
  test('adds text to the open page as one undo step', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'Summer by the lake');
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', 'Summer by the lake');
    const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
    const box = (await elementLocator(page, id).boundingBox())!;
    expect(box.x).toBeGreaterThan(paper.x);
    expect(box.x + box.width).toBeLessThan(paper.x + paper.width);

    await page.getByTestId('mobile-undo').tap();
    await expect.poll(() => texts(page)).toEqual([]);
    await page.getByTestId('mobile-redo').tap();
    await reloadAfterSave(page, 'Summer by the lake');
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', 'Summer by the lake');
  });

  test('shows emoji and Chinese characters, and says what no font has', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(field(page)).toBeFocused();
    const sheet = page.getByTestId('mobile-text-sheet');
    await page.keyboard.insertText('🎂🍓玩水的和果一起去');
    await expect(page.getByTestId('mobile-element').last()).toHaveAttribute('aria-label', '🎂🍓玩水的和果一起去');
    await expect(sheet).toContainText('Select words to style only those');
    await expect.poll(() => page.evaluate(() => [...document.fonts]
      .filter((face) => face.family.replace(/"/g, '').startsWith('Album ') && face.status === 'loaded' && face.style === 'normal').length)).toBe(2);
    await page.keyboard.insertText('한');
    await expect(sheet).toContainText('No font for 한');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/phone-warning.png` });
  });

  test('shows the text on the page while typing, and the box grows with it', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('One');
    const draft = page.getByTestId('mobile-element').last();
    await expect(draft).toHaveAttribute('aria-label', 'One');
    const before = (await draft.boundingBox())!.height;
    await page.keyboard.type(' long line that needs more room than a single line of the page can give it');
    await expect.poll(async () => (await draft.boundingBox())!.height).toBeGreaterThan(before * 1.2);
  });

  test('text left empty is not added', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(field(page)).toBeFocused();
    await page.getByTestId('mobile-stage-lock').tap();
    await expect(page.getByTestId('mobile-text-sheet')).toHaveCount(0);
    await expect.poll(() => texts(page)).toEqual([]);
    await expect(page.getByTestId('mobile-undo')).toBeDisabled();
  });

  test('a tap on selected text edits it, and one session is one undo step', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'Hello');
    await tapElement(page, id);
    await expect(field(page)).toHaveText('Hello');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type(' world');
    await page.getByTestId('mobile-text-bold').tap();
    await pickFont(page, 'gelasio');
    await page.getByTestId('mobile-text-align-right').tap();
    // Styling must not bring the keyboard back.
    await expect(field(page)).not.toBeFocused();
    await page.getByTestId('mobile-stage-lock').tap({ position: { x: 20, y: 20 } });
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', 'Hello world');

    await page.getByTestId('mobile-action-edit').tap();
    await expect(page.getByTestId('mobile-text-bold')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mobile-text-font')).toContainText('Gelasio');
    await expect(page.getByTestId('mobile-text-align-right')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mobile-text-sheet-close').tap();

    await page.getByTestId('mobile-undo').tap();
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', 'Hello');
  });

  test('writes a caption in a Chinese font', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, '生日快乐');
    await tapElement(page, id);
    await expect(field(page)).toBeFocused();
    await page.getByTestId('mobile-text-bold').tap();
    await pickFont(page, 'zcool-kuaile');
    await expect(page.getByTestId('mobile-text-font')).toContainText('快乐体');
    // It has only one style.
    await expect(field(page).locator('strong')).toHaveCount(0);
    await expect(page.getByTestId('mobile-text-bold')).toBeDisabled();
    await expect(page.getByTestId('mobile-text-sheet')).toContainText('Select words');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/mobile.png` });
    await page.getByTestId('mobile-text-sheet-close').tap();
    await reloadAfterSave(page, 'ZCOOL KuaiLe');
    await expect(elementLocator(page, id)).toHaveAttribute('aria-label', '生日快乐');
  });

  test('the font list closes on its own, and opens at the font in use', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'Hello');
    await tapElement(page, id);
    await pickFont(page, 'zhi-mang-xing');
    await page.getByTestId('mobile-text-font').tap();
    await waitUntilStill(page.getByTestId('mobile-font-sheet'));
    await expect(page.getByTestId('mobile-text-font-zhi-mang-xing')).toBeInViewport();
    await expect(page.getByTestId('mobile-text-font-zhi-mang-xing')).toHaveAttribute('aria-pressed', 'true');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/mobile-list.png` });
    // Back and a tap outside close only the list, and keep the font.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mobile-font-sheet')).toHaveCount(0);
    await page.getByTestId('mobile-text-font').tap();
    await waitUntilStill(page.getByTestId('mobile-font-sheet'));
    await page.getByTestId('mobile-font-sheet-backdrop').tap({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId('mobile-font-sheet')).toHaveCount(0);
    await expect(page.getByTestId('mobile-text-sheet')).toBeVisible();
    await expect(page.getByTestId('mobile-text-font')).toContainText('志莽行书');
  });

  test('new text starts in the font last picked for a whole text', async ({ mobilePage: page }) => {
    const font = page.getByTestId('mobile-text-font');
    const selectWord = async () => {
      // Opening the field puts the cursor at the end shortly after the focus.
      await expect(async () => {
        await field(page).press('End');
        for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
        await page.waitForTimeout(100);
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('two');
      }).toPass();
    };
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(font).toContainText('Inter');
    await field(page).tap();
    await page.keyboard.type('one two');
    await pickFont(page, 'lora');
    // A font for some of the words does not count.
    await selectWord();
    await pickFont(page, 'caveat');
    await page.getByTestId('mobile-text-sheet-close').tap();
    await reloadAfterSave(page, 'Caveat');
    await page.getByTestId('mobile-tool-text').tap();
    await expect(font).toContainText('Lora');
    await page.getByTestId('mobile-text-sheet-close').tap();

    // Without a remembered font, such as on another device, the font of most of the text is used.
    await page.evaluate(() => localStorage.removeItem('album-maker-last-fonts'));
    await page.getByTestId('mobile-tool-text').tap();
    await expect(font).toContainText('Lora');
  });

  test('styles only the selected words', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'plain bold');
    await tapElement(page, id);
    await expect(field(page)).toBeFocused();
    // Opening the field puts the cursor at the end shortly after the focus.
    await expect(async () => {
      await page.keyboard.press('End');
      for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
      await page.waitForTimeout(100);
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('bold');
    }).toPass();
    await page.getByTestId('mobile-text-bold').tap();
    await expect(field(page).locator('strong')).toHaveText('bold');
    // The words stay selected for the next style, although the field lost the focus.
    await expect(field(page)).not.toBeFocused();
    await page.getByTestId('mobile-text-italic').tap();
    await expect(field(page).locator('em')).toHaveText('bold');
    await expect(field(page).locator('.m-kept-selection')).toHaveText('bold');
    await page.getByTestId('mobile-text-sheet-close').tap();
    await page.getByTestId('mobile-action-edit').tap();
    await expect(field(page).locator('strong')).toHaveText('bold');
  });

  test('a style chosen before typing applies to the new text', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(field(page)).toBeFocused();
    await page.getByTestId('mobile-text-bold').tap();
    await expect(field(page)).not.toBeFocused();
    await field(page).tap();
    await page.keyboard.type('Title');
    await expect(field(page).locator('strong')).toHaveText('Title');
  });

  test('the size slider makes text larger', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    const id = await addText(page, 'Big');
    const before = (await elementLocator(page, id).boundingBox())!.height;
    await tapElement(page, id);
    await page.getByTestId('mobile-text-size').fill('72');
    await page.getByTestId('mobile-text-sheet-close').tap();
    await expect(page.getByTestId('mobile-pill')).toBeVisible();
    await expect.poll(async () => (await elementLocator(page, id).boundingBox())!.height).toBeGreaterThan(before * 1.8);
  });

  test('offers the bundled fonts and turns italic off for those without it', async ({ mobilePage: page }) => {
    const external: string[] = [];
    page.context().on('request', (request) => {
      if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) external.push(request.url());
    });
    await page.reload();
    await openSpread(page, 0);
    const id = await addText(page, 'Fonts');
    await tapElement(page, id);
    await page.getByTestId('mobile-text-font').tap();
    await expect(page.locator('[data-testid^="mobile-text-font-"] > span')).toHaveText([
      'Inter', 'Arimo', 'Tinos', 'Cousine', 'Gelasio', 'Playfair Display', 'Lora', 'Dancing Script', 'Caveat',
      '漫黑', '文楷', '滑油字', '快乐体', '小薇体', '龙藏体', '马善政楷书', '志莽行书',
    ]);
    await page.getByTestId('mobile-font-sheet-close').tap();
    await page.getByTestId('mobile-text-italic').tap();
    await expect(field(page).locator('em')).toHaveText('Fonts');
    await pickFont(page, 'dancing-script');
    await expect(field(page).locator('em')).toHaveCount(0);
    await expect(page.getByTestId('mobile-text-italic')).toBeDisabled();
    await expect(page.getByTestId('mobile-text-bold')).toBeEnabled();
    await pickFont(page, 'caveat');
    await expect(page.getByTestId('mobile-text-italic')).toBeDisabled();
    await pickFont(page, 'lora');
    await expect(page.getByTestId('mobile-text-italic')).toBeEnabled();
    expect(external).toEqual([]);
  });

  test('drags, duplicates and deletes text', async ({ mobilePage: page }) => {
    // The text lies right on the line between two photos.
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const photo = (await page.getByTestId('mobile-element').first().boundingBox())!;
    const id = await addText(page, 'Move me');
    const from = await centerOf(elementLocator(page, id));
    await touchDrag(page, from, { x: from.x, y: from.y - 100 });
    await expect.poll(async () => (await centerOf(elementLocator(page, id))).y).toBeCloseTo(from.y - 100, 0);
    expect((await page.getByTestId('mobile-element').first().boundingBox())!.width).toBeCloseTo(photo.width, 1);

    await page.getByTestId('mobile-action-duplicate').tap();
    await expect.poll(async () => (await texts(page)).length).toBe(2);
    await page.getByTestId('mobile-action-delete').tap();
    await expect.poll(async () => (await texts(page)).map((text) => text.id)).toEqual([id]);
    await page.getByTestId('mobile-undo').tap();
    await expect.poll(async () => (await texts(page)).length).toBe(2);
  });

  test('stays usable above the on-screen keyboard', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-text').tap();
    await expect(field(page)).toBeFocused();
    // What Chrome on Android reports when the keyboard opens: only the visual viewport shrinks.
    const visibleHeight = 472;
    await page.evaluate((height) => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => height });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    }, visibleHeight);
    await expect.poll(async () => (await page.getByTestId('mobile-app').boundingBox())!.height).toBe(visibleHeight);
    await waitUntilStill(field(page));
    const box = (await field(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThan(visibleHeight);
    const paper = (await page.getByTestId('mobile-page-left').boundingBox())!;
    expect(paper.height).toBeGreaterThan(100);
    expect(paper.y + paper.height).toBeLessThan((await page.getByTestId('mobile-text-sheet').boundingBox())!.y);
    // Nothing of the sheet has to be scrolled into view.
    const colors = (await page.getByRole('group', { name: 'Text color' }).boundingBox())!;
    expect(colors.y + colors.height).toBeLessThanOrEqual(visibleHeight);
  });
});
