/** Google Photos in the tests: `scripts/google-server.mjs` stands in for it. */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright/test';
import { openImagePool } from '../fixtures';
import { createAlbum, expect, type TestUser } from './fixtures';

export const GOOGLE_URL = process.env.TEST_GOOGLE_URL!;
export interface Item {
  id: string;
  filename: string;
  mimeType: string;
  data?: string;
  /** Answers every download with this instead. */
  status?: number;
  /** The same for the small version that the browser asks for. */
  smallStatus?: number;
  /** Answers this many downloads as if it were busy. */
  busyCount?: number;
  delayMs?: number;
  /** Of a video: Google's still of it as a PNG, and the small version, if there is one. */
  still?: string;
  small?: string;
  metadata?: object;
}

export const item = (filename: string, data: Buffer, options: Partial<Item> = {}): Item => ({
  id: randomUUID(), filename, mimeType: 'image/png', data: data.toString('base64'), ...options,
});

export const getGoogleState = async () => (await fetch(`${GOOGLE_URL}/test/state`)).json() as Promise<{
  grants: { code: string; redirectUri: string; refreshCount: number }[];
  sessions: string[];
  downloads: Record<string, number>;
  smallDownloads: Record<string, number>;
}>;

export const pick = async (sessionId: string, items: Item[]) => {
  const response = await fetch(`${GOOGLE_URL}/test/pick`, { method: 'POST', body: JSON.stringify({ sessionId, items }) });
  expect(response.ok).toBe(true);
};

/** Google's sign-in window, which gives the code at once. */
export const mockSignIn = (page: Page, code: string) => page.addInitScript((given) => {
  Object.assign(window, {
    google: {
      accounts: {
        oauth2: {
          initCodeClient: ({ scope }: { scope: string }) => {
            const code = scope.includes('photoslibrary.appendonly') ? `add:${given}` : given;
            const client: { callback?: (response: { code: string }) => void; requestCode: () => void } = { requestCode: () => client.callback?.({ code }) };
            return client;
          },
        },
      },
    },
  });
}, code);

export const importButton = (page: Page) => page.getByTestId('import-button');
export const poolImages = (page: Page) => page.getByTestId('pool-image');
export const status = (page: Page) => page.getByTestId('google-import-status');

/** Taps, and returns the picker session of the window that opens. */
export async function openPicker(page: Page, tap: () => Promise<void>): Promise<string> {
  const popup = page.waitForEvent('popup');
  await tap();
  const picker = await popup;
  await picker.waitForURL('**/picker/*/autoclose');
  const sessionId = new URL(picker.url()).pathname.split('/')[2];
  await picker.close();
  return sessionId;
}

/** Signs in to Google Photos in the image pool. */
export async function connect(page: Page): Promise<void> {
  await openImagePool(page);
  await importButton(page).click();
  await expect(page.getByTestId('choose-photos-button')).toBeVisible();
}

export async function openConnected(openDevice: (user: TestUser) => Promise<{ page: Page }>, user: TestUser, code = `code-${randomUUID()}`) {
  const { page } = await openDevice(user);
  await mockSignIn(page, code);
  await page.reload();
  await createAlbum(page, 'Trip');
  await connect(page);
  return { page, code };
}

export const choosePhotos = (page: Page) => openPicker(page, () => page.getByTestId('choose-photos-button').click());
export const importAgain = (page: Page) => openPicker(page, () => importButton(page).click());

/** The elements on the pages of the open album. */
export const readPlaced = (page: Page) => page.evaluate(async () => {
  const storePath = '/src/states/albumStore.ts';
  const { useAlbumStore } = await import(/* @vite-ignore */ storePath);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return useAlbumStore.getState().album.spreads.flatMap((spread: any) => spread.elements);
});
