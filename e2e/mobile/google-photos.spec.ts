import type { Page } from 'playwright/test';
import { expect, openSpread, test } from './fixtures';

declare global {
  interface Window {
    openedPerTap: string[][];
    pickerSessions: number;
    signIn: { config: { error_callback: (error: { type: string }) => void }; callback: (response: { code: string }) => void };
  }
}

const importButton = (page: Page) => page.getByTestId('mobile-import-google-photos');
const chooseButton = (page: Page) => page.getByTestId('mobile-choose-photos');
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
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/functions/auth')) return Response.json({ access_token: 'token', expires_in: 3599 });
      if (!url.startsWith('https://photospicker.googleapis.com/')) return realFetch(input, init);
      if (url.includes('/mediaItems')) return Response.json({ mediaItems: [] });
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
    await importButton(page).tap();
    await expect.poll(async () => (await openedPerTap(page)).at(-1)).toEqual(['sign-in']);
    await page.evaluate(() => window.signIn.callback({ code: 'code' }));

    // The first tap was used up by signing in.
    await expect(chooseButton(page)).toBeVisible();
    const picker = page.waitForEvent('popup');
    await chooseButton(page).tap();
    await (await picker).waitForURL('https://photos.google.com/picker/autoclose');
    expect((await openedPerTap(page)).at(-1)).toEqual(['google-photos-picker']);
    await expect(chooseButton(page)).toHaveCount(0);

    await expect(importButton(page)).toBeEnabled();
    await importButton(page).tap();
    await expect.poll(() => page.evaluate(() => window.pickerSessions)).toBe(2);
    expect((await openedPerTap(page)).at(-1)).toEqual(['google-photos-picker']);
    await expect(importButton(page)).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('says when sign-in was blocked or closed', async ({ mobilePage: page }) => {
    await mockGoogle(page);
    await openSpread(page, 0);
    await page.getByTestId('mobile-tool-photos').tap();
    for (const [type, message] of [['popup_failed_to_open', 'Allow pop-ups'], ['popup_closed', 'closed before it finished']]) {
      await importButton(page).tap();
      await expect.poll(async () => (await openedPerTap(page)).at(-1)).toEqual(['sign-in']);
      await page.evaluate((errorType) => window.signIn.config.error_callback({ type: errorType }), type);
      await expect(page.getByRole('alert')).toContainText(message);
      await expect(importButton(page)).toBeEnabled();
    }
  });
});
