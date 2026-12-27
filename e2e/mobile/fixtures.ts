import { test as base, expect, type Locator, type Page } from 'playwright/test';
import { DOUBLE_TAP_MS } from '../../src/mobile/gestures/constants';

/** The app on a phone, open on the storyboard. */
export const test = base.extend<{ mobilePage: Page }>({
  mobilePage: async ({ page }, runFixture) => {
    await page.goto('/');
    await expect(page.getByTestId('mobile-storyboard')).toBeVisible();
    await runFixture(page);
  },
});

export { expect };

export interface Point {
  x: number;
  y: number;
}

export async function centerOf(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element has no box to touch.');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Waits for slides and page moves to end, so that measured positions can be touched. */
export async function waitUntilStill(locator: Locator): Promise<void> {
  let last = '';
  await expect.poll(async () => {
    const previous = last;
    last = JSON.stringify(await locator.boundingBox());
    return last === previous;
  }, { intervals: [80] }).toBe(true);
}

/** Drives real touch input through CDP. One array entry per finger. */
export async function withTouch(
  page: Page,
  run: (touch: {
    start: (points: Point[]) => Promise<void>;
    move: (points: Point[]) => Promise<void>;
    end: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((point, id) => ({ ...point, id })),
    });
  try {
    await run({
      start: (points) => send('touchStart', points).then(() => undefined),
      move: (points) => send('touchMove', points).then(() => undefined),
      end: () => send('touchEnd', []).then(() => undefined),
    });
  } finally {
    await session.detach();
  }
}

export async function touchDrag(page: Page, from: Point, to: Point, steps = 8): Promise<void> {
  await withTouch(page, async (touch) => {
    await touch.start([from]);
    for (let step = 1; step <= steps; step++) {
      await touch.move([{
        x: from.x + ((to.x - from.x) * step) / steps,
        y: from.y + ((to.y - from.y) * step) / steps,
      }]);
    }
    await touch.end();
  });
}

/** Holds a finger still until `until` resolves, then lifts it. */
export async function longPress(page: Page, locator: Locator, until: () => Promise<void>): Promise<void> {
  const point = await centerOf(locator);
  await withTouch(page, async (touch) => {
    await touch.start([point]);
    await until();
    await touch.end();
  });
}

export async function swipeStage(page: Page, direction: 'left' | 'right'): Promise<void> {
  const center = await centerOf(page.getByTestId('mobile-stage'));
  const offset = direction === 'left' ? 90 : -90;
  await touchDrag(page, { x: center.x + offset, y: center.y }, { x: center.x - offset, y: center.y });
}

export async function openSpread(page: Page, index: number): Promise<void> {
  await page.getByTestId('mobile-spread-open').nth(index).tap();
  await expect(page.getByTestId('mobile-spread-view')).toBeVisible();
  await expect(page.getByTestId('mobile-current-spread')).toBeVisible();
}

/** Adds the generated test photos from an open photo sheet. */
export async function importTestPhotos(page: Page): Promise<void> {
  await page.getByTestId('mobile-choose-source').tap();
  await page.getByTestId('mobile-import-dummy-colors').tap();
  await expect(page.getByTestId('mobile-photo').first()).toBeVisible();
}

/** Makes the first page from the pool photos at `photoIndices` and stays on it. */
export async function makePage(page: Page, photoIndices: number[], layoutId: string): Promise<void> {
  await page.getByTestId('mobile-start-from-photos').tap();
  await importTestPhotos(page);
  for (const index of photoIndices) await page.getByTestId('mobile-photo').nth(index).tap();
  await page.getByTestId('mobile-make-page').tap();
  await page.getByTestId(`mobile-suggestion-${layoutId}`).tap();
  await expect(page.getByTestId('mobile-layout-suggestions')).toHaveCount(0);
}

export interface ElementState {
  id: string;
  type: string;
  assetId: string | undefined;
  isEmpty: boolean;
}

/** What is on the open spread, in stacking order. */
export async function getElements(page: Page, type?: 'image' | 'text' | 'shape'): Promise<ElementState[]> {
  const elements = await page.getByTestId('mobile-element').evaluateAll((nodes) => nodes.map((node) => {
    const { elementId, elementType, assetId, empty } = (node as HTMLElement).dataset;
    return { id: elementId!, type: elementType!, assetId, isEmpty: empty === 'true' };
  }));
  return elements.filter((element) => !type || element.type === type);
}

export const getAssetIds = async (page: Page) => (await getElements(page, 'image')).map((element) => element.assetId);

export function elementLocator(page: Page, elementId: string): Locator {
  return page.locator(`[data-testid="mobile-element"][data-element-id="${elementId}"]`);
}

/** Two fingers moving along a horizontal line around `center`, from one distance apart to another. */
export async function pinch(page: Page, center: Point, fromGap: number, toGap: number, steps = 8): Promise<void> {
  const fingers = (gap: number) => [
    { x: center.x - gap / 2, y: center.y },
    { x: center.x + gap / 2, y: center.y },
  ];
  await withTouch(page, async (touch) => {
    await touch.start(fingers(fromGap));
    for (let step = 1; step <= steps; step++) {
      await touch.move(fingers(fromGap + ((toGap - fromGap) * step) / steps));
    }
    await touch.end();
  });
}

export async function doubleTap(page: Page, locator: Locator): Promise<void> {
  const { x, y } = await centerOf(locator);
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

/** Reloads once the stored album contains `expected`, because saving to IndexedDB takes a moment. */
export async function reloadAfterSave(page: Page, expected: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open('AlbumEditorDB-v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction('albums').objectStore('albums').getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        open.result.close();
        resolve(JSON.stringify(request.result.map((row: { data: string }) => JSON.parse(row.data))));
      };
    };
  }))).toContain(expected);
  await page.reload();
}

/** Taps once, late enough after earlier taps to not count as a double tap. */
export async function tapElement(page: Page, elementId: string): Promise<void> {
  await page.waitForTimeout(DOUBLE_TAP_MS + 20);
  await waitUntilStill(elementLocator(page, elementId));
  const { x, y } = await centerOf(elementLocator(page, elementId));
  await page.touchscreen.tap(x, y);
}

/** Adds text to the open page and closes the text sheet. */
export async function addText(page: Page, text: string): Promise<string> {
  await page.getByTestId('mobile-tool-text').tap();
  await expect(page.getByTestId('mobile-text-field')).toBeFocused();
  await page.keyboard.type(text);
  await page.getByTestId('mobile-text-sheet-close').tap();
  await expect(page.getByTestId('mobile-pill')).toBeVisible();
  const [added] = (await getElements(page, 'text')).slice(-1);
  await waitUntilStill(elementLocator(page, added.id));
  return added.id;
}

/** Color of the open spread's canvas at a spot given as a share of its size. */
export async function readCanvasColor(page: Page, x: number, y: number): Promise<number[]> {
  return page.getByTestId('mobile-current-spread').locator('canvas').evaluate((node, spot) => {
    const canvas = node as HTMLCanvasElement;
    const pixel = canvas.getContext('2d')!.getImageData(canvas.width * spot.x, canvas.height * spot.y, 1, 1);
    return [...pixel.data.slice(0, 3)];
  }, { x, y });
}
