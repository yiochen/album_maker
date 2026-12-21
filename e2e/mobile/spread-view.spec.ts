import { expect, openSpread, swipeStage, test, touchDrag, centerOf } from './fixtures';

test.describe('Mobile spread view', () => {
  test.beforeEach(async ({ mobilePage: page }) => {
    const cards = page.getByTestId('mobile-spread-card');
    while (await cards.count() < 2) await page.getByTestId('mobile-new-spread').tap();
    await openSpread(page, 0);
  });

  test('shows one page with the other peeking in at the edge', async ({ mobilePage: page }) => {
    const viewWidth = page.viewportSize()!.width;
    const left = (await page.getByTestId('mobile-page-left').boundingBox())!;
    const right = (await page.getByTestId('mobile-page-right').boundingBox())!;
    expect(left.x).toBeGreaterThanOrEqual(0);
    expect(left.x + left.width).toBeLessThan(viewWidth);
    expect(right.x).toBeLessThan(viewWidth - 20);
    expect(right.x + right.width).toBeGreaterThan(viewWidth);
    await expect(page.getByTestId('mobile-page-left')).toHaveAttribute('data-focused', 'true');
    await expect(page.getByTestId('mobile-page-right')).toHaveAttribute('data-focused', 'false');
  });

  test('swipes page by page across spreads and stops at the ends', async ({ mobilePage: page }) => {
    const pageTitle = page.getByTestId('mobile-page-title');
    await expect(pageTitle).toHaveText('Left page · p1');

    await swipeStage(page, 'right');
    await expect(pageTitle).toHaveText('Left page · p1');

    await swipeStage(page, 'left');
    await expect(pageTitle).toHaveText('Right page · p2');
    await swipeStage(page, 'left');
    await expect(pageTitle).toHaveText('Left page · p3');
    await expect(page.getByTestId('mobile-spread-title')).toContainText('Spread 2');
    await swipeStage(page, 'right');
    await expect(pageTitle).toHaveText('Right page · p2');
  });

  test('a short drag snaps back', async ({ mobilePage: page }) => {
    const center = await centerOf(page.getByTestId('mobile-stage'));
    await touchDrag(page, center, { x: center.x - 35, y: center.y });
    await expect(page.getByTestId('mobile-page-title')).toHaveText('Left page · p1');
  });

  test('tapping the peeking page moves to it', async ({ mobilePage: page }) => {
    const stage = (await page.getByTestId('mobile-stage').boundingBox())!;
    await page.touchscreen.tap(stage.x + stage.width - 12, stage.y + stage.height / 2);
    await expect(page.getByTestId('mobile-page-title')).toHaveText('Right page · p2');
  });

  test('shows the whole spread and swipes spread by spread', async ({ mobilePage: page }) => {
    const viewWidth = page.viewportSize()!.width;
    await page.getByTestId('mobile-whole-spread').tap();
    await expect(page.getByTestId('mobile-page-title')).toHaveText('Pages 1–2');
    await expect.poll(async () => {
      const box = (await page.getByTestId('mobile-current-spread').boundingBox())!;
      return box.x >= 0 && box.x + box.width <= viewWidth;
    }).toBe(true);

    await swipeStage(page, 'left');
    await expect(page.getByTestId('mobile-page-title')).toHaveText('Pages 3–4');
  });

  test('Back returns to the storyboard', async ({ mobilePage: page }) => {
    await swipeStage(page, 'left');
    await swipeStage(page, 'left');
    await expect(page.getByTestId('mobile-page-title')).toHaveText('Left page · p3');
    await page.goBack();
    await expect(page.getByTestId('mobile-storyboard')).toBeVisible();
  });

  test('a tap right after a quick swipe is not lost', async ({ mobilePage: page }) => {
    await openSpread(page, 0);
    await swipeStage(page, 'left');
    await page.getByTestId('mobile-tool-layout').tap();
    await expect(page.getByTestId('mobile-layout-sheet')).toBeVisible();
  });
});
