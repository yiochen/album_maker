import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Browser, type BrowserContextOptions, type Page } from 'playwright/test';

const url = process.env.VITE_SUPABASE_URL ?? '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.TEST_SERVICE_ROLE_KEY ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
  throw new Error('These tests only run against a local Supabase. Start them with `npm run test:server`.');
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
export const newClient = () => createClient(url, anonKey, noSession);
/** Has all rights. Only for preparing and checking tests. */
export const admin = createClient(url, serviceKey, noSession);

export interface TestUser {
  id: string;
  email: string;
  password: string;
  session: Session;
  /** Has the rights of the user. */
  client: SupabaseClient;
}

interface UserOptions {
  isAllowed?: boolean;
  /** Accounts made by signing in with Google have exactly this provider. */
  providers?: string[];
}

/** Signs in with a password, because tests can't use Google. */
export async function createUser({ isAllowed = true, providers = ['google'] }: UserOptions = {}): Promise<TestUser> {
  const email = `${randomUUID()}@example.com`;
  const password = randomUUID();
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const { id } = created.data.user;
  const updated = await admin.auth.admin.updateUserById(id, { app_metadata: { provider: providers[0], providers } });
  if (updated.error) throw updated.error;
  if (isAllowed) {
    const { error } = await admin.from('allowed_emails').insert({ email });
    if (error) throw error;
  }
  const client = newClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { id, email, password, session: data.session!, client };
}

/** Signing out ends a session for good, so signing in again needs a new one. */
export async function renewSession({ email, password }: TestUser): Promise<Session> {
  const { data, error } = await newClient().auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session!;
}

export interface Device {
  page: Page;
  setOffline: (isOffline: boolean) => Promise<void>;
}

/** Makes the app sync now, like switching back to its tab does. */
export const focusWindow = (page: Page) => page.evaluate(() => {
  window.dispatchEvent(new Event('focus'));
});

export const test = base.extend<{
  user: TestUser;
  /** Opens the app in a browser of its own, with empty storage. */
  openDevice: (user: TestUser | null, options?: BrowserContextOptions) => Promise<Device>;
}>({
  // eslint-disable-next-line no-empty-pattern
  user: async ({}, runFixture) => {
    await runFixture(await createUser());
  },
  openDevice: async ({ browser, baseURL }: { browser: Browser; baseURL?: string }, runFixture) => {
    const contexts: { close: () => Promise<void> }[] = [];
    await runFixture(async (user, options = {}) => {
      const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, ...options });
      contexts.push(context);
      const page = await context.newPage();
      await page.goto('/');
      await expect(page.getByTestId('album-name-input')).toBeVisible();
      if (user) await signInOn(page, user);
      return { page, setOffline: (isOffline) => context.setOffline(isOffline) };
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

/** Puts a session where the app finds it after a reload, as if the redirect from Google had just happened. */
export async function signInOn(page: Page, user: TestUser): Promise<void> {
  await page.evaluate((session) => localStorage.setItem('album-maker-session', session), JSON.stringify(user.session));
  await page.reload();
  await expect(page.getByTestId('album-name-input')).toBeVisible();
  await expect(page.getByTestId('sync-status').first()).toBeVisible();
  // Until the server has said whether the account is enabled, new albums stay on the device.
  await expect.poll(() => page.evaluate(() => (
    JSON.parse(localStorage.getItem('album-maker-account') ?? '{}').isEnabled ?? null
  ))).not.toBeNull();
}

const list = (page: Page) => page.locator('.album-selector-dropdown');
/** Clicks until the list is open or closed, because a click during a re-render can get lost. */
const setListOpen = (page: Page, isOpen: boolean) => expect(async () => {
  if (await list(page).isVisible() !== isOpen) await page.locator('.album-selector-toggle').click();
  await expect(list(page)).toBeVisible({ visible: isOpen, timeout: 1000 });
}).toPass({ timeout: 15_000 });

export async function createAlbum(page: Page, name: string): Promise<void> {
  await setListOpen(page, true);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.locator('.album-name-input').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByTestId('album-name-input')).toHaveValue(name);
  await setListOpen(page, false);
}

export async function openAlbum(page: Page, name: string): Promise<void> {
  await setListOpen(page, true);
  await page.getByTestId('album-list-item').filter({ has: page.getByText(name, { exact: true }) }).click();
  await expect(page.getByTestId('album-name-input')).toHaveValue(name);
}

export async function listAlbumNames(page: Page): Promise<string[]> {
  await setListOpen(page, true);
  await expect(page.getByTestId('album-list-item').first()).toBeVisible();
  const names = await page.locator('.album-list-item-name').allTextContents();
  await setListOpen(page, false);
  return names.sort();
}

/** Status of the open album. */
export const expectStatus = (page: Page, status: string) => (
  expect(page.locator('.toolbar-left > .sync-status, .m-header > .sync-status')).toHaveAttribute('data-status', status, { timeout: 15_000 })
);

/** Adds an empty photo frame, which is the simplest change to a page. */
export const addFrame = (page: Page) => page.getByTestId('add-image-btn').click();

export const countFrames = (page: Page): Promise<number> => page.evaluate(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const canvas = (window as any).__FABRIC_CANVAS__;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return canvas?.getObjects().filter((object: any) => object.data?.id && object.data.id !== 'seam').length ?? 0;
});

interface ServerAlbum {
  id: string;
  name: string;
  rev: number;
  deleted_at: string | null;
  frames: number;
}

/** What the server has, sorted by name. */
export async function getServerAlbums(user: TestUser): Promise<ServerAlbum[]> {
  const { data, error } = await admin.from('albums').select('id, name, rev, deleted_at, data').eq('owner_id', user.id).order('name');
  if (error) throw error;
  return data.map(({ data: album, ...row }) => ({
    ...row,
    frames: album.spreads.flatMap((spread: { elements: unknown[] }) => spread.elements).length,
  }));
}

export { expect };
