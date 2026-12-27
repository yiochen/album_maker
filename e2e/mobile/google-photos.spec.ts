import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from 'playwright/test';
import sharp from 'sharp';
import { expect, openSpread, test } from './fixtures';

declare global {
  interface Window {
    openedPerTap: string[][];
    pickerSessions: number;
    pickedItems: object[];
    signIn: { config: { error_callback: (error: { type: string }) => void }; callback: (response: { code: string }) => void };
  }
}

const addButton = (page: Page) => page.getByTestId('mobile-choose-source');
const chooseButton = (page: Page) => page.getByTestId('mobile-choose-photos');
async function tapImport(page: Page): Promise<void> {
  await addButton(page).tap();
  await page.getByTestId('mobile-import-google-photos').tap();
}
const openedPerTap = (page: Page) => page.evaluate(() => window.openedPerTap);

/** Stands in for Google, and records which windows every tap opens. */
async function mockGoogle(page: Page): Promise<void> {
  await page.context().route('https://photos.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'Picker' }));
  await page.evaluate(() => {
    window.openedPerTap = [];
    Object.assign(window, {
      google: {
        accounts: {
          oauth2: {
            initCodeClient: (config: Window['signIn']['config']) => {
              const client = {
                config,
                callback: () => {},
                requestCode: () => window.openedPerTap.at(-1)!.push('sign-in'),
              };
              window.signIn = client;
              return client;
            },
          },
        },
      },
    });
    window.addEventListener('click', () => window.openedPerTap.push([]), true);
    const open = window.open.bind(window);
    window.open = (...args) => {
      window.openedPerTap.at(-1)!.push(String(args[1]));
      return open(...args);
    };
    // Not with `route()`, which does not see requests that pass through the service worker.
    window.pickerSessions = 0;
    window.pickedItems = [];
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/functions/auth')) return Response.json({ access_token: 'token', expires_in: 3599 });
      if (!url.startsWith('https://photospicker.googleapis.com/')) return realFetch(input, init);
      if (url.includes('/mediaItems')) return Response.json({ mediaItems: window.pickedItems });
      if (init?.method === 'POST') window.pickerSessions++;
      return Response.json({ id: 's', pickerUri: 'https://photos.google.com/picker', mediaItemsSet: true });
    };
  });
}

test.describe('Mobile Google Photos', () => {
  test('opens one window per tap, and picks again without signing in', async ({ mobilePage: page }) => {
    await mockGoogle(page);
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-photos').tap();
    await tapImport(page);
    await expect.poll(async () => (await openedPerTap(page)).at(-1)).toEqual(['sign-in']);
    await page.evaluate(() => window.signIn.callback({ code: 'code' }));

    // The first tap was used up by signing in.
    await expect(chooseButton(page)).toBeVisible();
    const picker = page.waitForEvent('popup');
    await chooseButton(page).tap();
    await (await picker).waitForURL('https://photos.google.com/picker/autoclose');
    expect((await openedPerTap(page)).at(-1)).toEqual(['google-photos-picker']);
    await expect(chooseButton(page)).toHaveCount(0);

    await expect(addButton(page)).toBeEnabled();
    await tapImport(page);
    await expect.poll(() => page.evaluate(() => window.pickerSessions)).toBe(2);
    expect((await openedPerTap(page)).at(-1)).toEqual(['google-photos-picker']);
    await expect(addButton(page)).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('without an account, gets several photos at once and shows the oldest first', async ({ mobilePage: page }) => {
    // The first originals are held back until several were asked for, so one at a time would never end.
    const PARALLEL = 5;
    const waiting: (() => void)[] = [];
    let originalCount = 0;
    const google = createServer((request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Allow-Headers', 'authorization');
      if (request.method === 'OPTIONS') {
        response.end();
        return;
      }
      const index = Number(/photo-(\d)/.exec(request.url!)![1]);
      const send = async () => {
        response.setHeader('Content-Type', 'image/png');
        response.end(await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: index * 30, g: 90, b: 90 } } }).png().toBuffer());
      };
      if (!request.url!.endsWith('=d')) {
        void send();
        return;
      }
      originalCount++;
      waiting.push(() => void send());
      if (originalCount >= PARALLEL) waiting.splice(0).forEach((release) => release());
    });
    await new Promise<void>((resolve) => { google.listen(0, () => resolve()); });
    try {
      const address = `http://localhost:${(google.address() as AddressInfo).port}`;
      await mockGoogle(page);
      const days = [3, 6, 1, 5, 2, 4];
      await page.evaluate(({ base, order }) => {
        window.pickedItems = order.map((day) => ({
          id: `id-${day}`,
          createTime: `2026-07-0${day}T12:00:00.123Z`,
          mediaFile: {
            baseUrl: `${base}/photo-${day}`, filename: `day-${day}.png`, mimeType: 'image/png', mediaFileMetadata: { width: '40', height: '30' },
          },
        }));
      }, { base: address, order: days });
      await openSpread(page, 0);
      await page.getByTestId('mobile-tool-photos').tap();
      await tapImport(page);
      await expect.poll(async () => (await openedPerTap(page)).at(-1)).toEqual(['sign-in']);
      await page.evaluate(() => window.signIn.callback({ code: 'code' }));
      await chooseButton(page).tap();

      const photos = page.getByTestId('mobile-photo');
      await expect(photos).toHaveCount(days.length);
      await expect(addButton(page)).toBeEnabled();
      expect(await photos.evaluateAll((all) => all.map((photo) => photo.getAttribute('aria-label'))))
        .toEqual([1, 2, 3, 4, 5, 6].map((day) => `day-${day}.png`));

      // A later import of a newer photo comes last by date, or first by import.
      await page.evaluate((base) => {
        window.pickedItems = [{
          id: 'id-7', createTime: '2026-08-01T12:00:00Z',
          mediaFile: { baseUrl: `${base}/photo-7`, filename: 'day-7.png', mimeType: 'image/png', mediaFileMetadata: { width: '40', height: '30' } },
        }];
      }, address);
      await tapImport(page);
      await expect(photos).toHaveCount(days.length + 1);
      await expect(photos.last()).toHaveAttribute('aria-label', 'day-7.png');
      await page.getByTestId('photo-order').selectOption('imported');
      await expect(photos.first()).toHaveAttribute('aria-label', 'day-7.png');
      await page.screenshot({ path: test.info().outputPath('phone-order.png') });
      // This device remembers it.
      await page.waitForTimeout(1500);
      await page.reload();
      await page.getByTestId('mobile-tool-photos').tap();
      await expect(page.getByTestId('photo-order')).toHaveValue('imported');
      await expect(photos.first()).toHaveAttribute('aria-label', 'day-7.png');
    } finally {
      google.closeAllConnections();
      google.close();
    }
  });

  test('says when sign-in was blocked or closed', async ({ mobilePage: page }) => {
    await mockGoogle(page);
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-photos').tap();
    for (const [type, message] of [['popup_failed_to_open', 'Allow pop-ups'], ['popup_closed', 'closed before it finished']]) {
      await tapImport(page);
      await expect.poll(async () => (await openedPerTap(page)).at(-1)).toEqual(['sign-in']);
      await page.evaluate((errorType) => window.signIn.config.error_callback({ type: errorType }), type);
      await expect(page.getByRole('alert')).toContainText(message);
      await expect(addButton(page)).toBeEnabled();
    }
  });
});
