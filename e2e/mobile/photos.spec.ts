import { expect, getAssetIds, getElements, elementLocator, importTestPhotos, makePage, reloadAfterSave, swipeStage, test } from './fixtures';

test.describe('Mobile photos and layouts', () => {
  test('makes a page from picked photos in picking order', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-start-from-photos').tap();
    await expect(page.getByTestId('mobile-make-page')).toBeDisabled();
    await importTestPhotos(page);

    const photos = page.getByTestId('mobile-photo');
    for (const index of [12, 0, 6]) await photos.nth(index).tap();
    await expect(photos.nth(12).getByTestId('mobile-photo-order')).toHaveText('1');
    await expect(photos.nth(6).getByTestId('mobile-photo-order')).toHaveText('3');
    await photos.nth(0).tap();
    await expect(photos.nth(6).getByTestId('mobile-photo-order')).toHaveText('2');
    await photos.nth(1).tap();

    await page.getByTestId('mobile-make-page').tap();
    // Only layouts for three photos are offered.
    const offered = await page.locator('[data-testid^="mobile-suggestion-"]')
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.testid!));
    expect(offered.length).toBeGreaterThan(3);
    expect(offered.every((id) => id.startsWith('mobile-suggestion-three-image'))).toBe(true);

    await page.getByTestId('mobile-suggestion-three-image-full-bleed-right-stack').tap();
    await expect.poll(() => getAssetIds(page)).toEqual([
      'dummy-F97316-5472x3648', 'dummy-EF4444-4000x6000', 'dummy-EF4444-6000x4000',
    ]);

    await page.getByTestId('mobile-undo').tap();
    await expect(page.getByTestId('mobile-element')).toHaveCount(0);
    await page.getByTestId('mobile-redo').tap();
    await expect(page.getByTestId('mobile-element')).toHaveCount(3);
  });

  test('Back to photos keeps the selection', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-start-from-photos').tap();
    await importTestPhotos(page);
    await page.getByTestId('mobile-photo').nth(3).tap();
    await page.getByTestId('mobile-make-page').tap();
    await page.getByTestId('mobile-back-to-photos').tap();
    await expect(page.getByTestId('mobile-photo').nth(3)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('mobile-make-page')).toHaveText('Make page (1)');
  });

  test('changing the layout keeps photos in order and leaves spare frames empty', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1, 2], 'three-image-full-bleed-right-stack');
    const photos = await getAssetIds(page);

    await page.getByTestId('mobile-tool-layout').tap();
    await page.getByTestId('mobile-layout-count-4').tap();
    await page.getByTestId('mobile-layout-four-image-full-bleed-grid').tap();
    await expect.poll(() => getAssetIds(page)).toEqual([...photos, undefined]);
    expect((await getElements(page)).map((element) => element.isEmpty)).toEqual([false, false, false, true]);

    await page.getByTestId('mobile-layout-count-2').tap();
    await page.getByTestId('mobile-layout-two-image-full-bleed-vertical').tap();
    await expect.poll(() => getAssetIds(page)).toEqual(photos.slice(0, 2));
    await expect(page.getByTestId('mobile-toast')).toContainText("1 photo didn't fit");
    await page.getByTestId('mobile-toast-action').tap();
    await expect.poll(() => getAssetIds(page)).toEqual([...photos, undefined]);
  });

  test('mirroring swaps left and right and nothing else', async ({ mobilePage: page }) => {
    await makePage(page, [0, 1], 'two-image-full-bleed-vertical');
    const [first, second] = await getElements(page);
    await page.getByTestId('mobile-tool-layout').tap();
    const isFirstOnTheLeft = async () => {
      const a = (await elementLocator(page, first.id).boundingBox())!;
      const b = (await elementLocator(page, second.id).boundingBox())!;
      return a.x < b.x;
    };
    expect(await isFirstOnTheLeft()).toBe(true);
    await page.getByTestId('mobile-layout-mirror').tap();
    await expect.poll(isFirstOnTheLeft).toBe(false);
    await page.getByTestId('mobile-layout-mirror').tap();
    await expect.poll(isFirstOnTheLeft).toBe(true);
  });

  test('tapping an empty frame fills it, and the photo survives a reload', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-spread-open').first().tap();
    await page.getByTestId('mobile-tool-layout').tap();
    await page.getByTestId('mobile-layout-count-2').tap();
    await page.getByTestId('mobile-layout-two-image-full-bleed-horizontal').tap();
    await page.getByTestId('mobile-layout-sheet-close').tap();

    const [first, second] = await getElements(page);
    expect([first.isEmpty, second.isEmpty]).toEqual([true, true]);

    await elementLocator(page, second.id).tap();
    await expect(page.getByTestId('mobile-photo-sheet')).toContainText('Choose a photo');
    await importTestPhotos(page);
    await page.getByTestId('mobile-photo').nth(4).tap();
    await expect(page.getByTestId('mobile-photo-sheet')).toHaveCount(0);
    await expect.poll(() => getAssetIds(page)).toEqual([undefined, 'dummy-EF4444-3840x2160']);

    // The pool holds this ID too, so look for the filled frame.
    await reloadAfterSave(page, '"assetId":"dummy-EF4444-3840x2160","originalWidth"');
    await expect.poll(() => getAssetIds(page)).toEqual([undefined, 'dummy-EF4444-3840x2160']);
  });

  test('fills the empty frames of the focused page only', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    await swipeStage(page, 'left');
    await page.getByTestId('mobile-tool-layout').tap();
    await page.getByTestId('mobile-layout-count-3').tap();
    await page.getByTestId('mobile-layout-three-image-full-bleed-wide-top').tap();
    await page.getByTestId('mobile-layout-sheet-close').tap();

    await page.getByTestId('mobile-tool-photos').tap();
    // The photo that is used already is last.
    await page.getByTestId('mobile-photo').nth(0).tap();
    await page.getByTestId('mobile-photo').nth(1).tap();
    await expect(page.getByTestId('mobile-fill-empty')).toHaveText('Fill 3 empty');
    await page.getByTestId('mobile-fill-empty').tap();
    await expect.poll(() => getAssetIds(page)).toEqual([
      'dummy-EF4444-4032x3024', 'dummy-EF4444-6000x4000', 'dummy-EF4444-5472x3648', undefined,
    ]);
  });

  test('shows used photos last, marks them and can hide them', async ({ mobilePage: page }) => {
    await makePage(page, [1], 'one-image-full-bleed');
    await page.getByTestId('mobile-tool-photos').tap();
    const photos = page.getByTestId('mobile-photo');
    await expect(photos.last()).toContainText('Used');
    await expect(photos.filter({ hasText: 'Used' })).toHaveCount(1);
    const names = await photos.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
    expect(names.slice(0, 2)).toEqual(['EF4444_4032x3024.png', 'EF4444_5472x3648.png']);
    expect(names.at(-1)).toBe('EF4444_6000x4000.png');
    const count = names.length;
    await page.getByTestId('mobile-unused-only').tap();
    await expect(photos).toHaveCount(count - 1);
  });

  test('uploads photos from the phone and reports files it cannot read', async ({ mobilePage: page }) => {
    const png = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(600, 400);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#3366cc';
      ctx.fillRect(0, 0, 600, 400);
      return Array.from(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()));
    });
    await page.getByTestId('mobile-start-from-photos').tap();
    await page.getByTestId('mobile-file-input').setInputFiles([
      { name: 'beach.png', mimeType: 'image/png', buffer: Buffer.from(png) },
      { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') },
    ]);
    await expect(page.getByTestId('mobile-photo')).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('broken.png');

    await page.getByTestId('mobile-photo').tap();
    await page.getByTestId('mobile-make-page').tap();
    await page.getByTestId('mobile-suggestion-one-image-full-bleed').tap();
    await expect.poll(async () => (await getAssetIds(page))[0]).toMatch(/^sha256-/);
  });

  test('a reload does not reopen the photo sheet', async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    await reloadAfterSave(page, '"elements":[{');
    await expect(page.getByTestId('mobile-element')).toHaveCount(1);
    await expect(page.getByTestId('mobile-photo-sheet')).toHaveCount(0);
  });

  test('a blank page offers to add photos', async ({ mobilePage: page }) => {
    await page.getByTestId('mobile-spread-open').first().tap();
    await page.getByTestId('mobile-add-photos').tap();
    await expect(page.getByTestId('mobile-photo-sheet')).toBeVisible();
  });
});
