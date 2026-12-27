import { devices } from 'playwright/test';
import {
  addFrame, admin, countFrames, createAlbum, createUser, expect, expectStatus, focusWindow, getServerAlbums, listAlbumNames,
  openAlbum, renewSession, signInOn, test,
} from './fixtures';

const phone = devices['Pixel 7'];

test('signed out, nothing leaves the device', async ({ openDevice }) => {
  const { page } = await openDevice(null);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).port !== '5174') requests.push(request.url());
  });
  await createAlbum(page, 'Private');
  await addFrame(page);
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(page.getByTestId('album-name-input')).toHaveValue('Private');
  await expect(page.getByTestId('sync-status')).toHaveCount(0);
  expect(requests.filter((url) => url.startsWith('http'))).toEqual([]);

  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
});

test('signing in goes to Google and lets the user pick an account', async ({ openDevice }) => {
  const { page } = await openDevice(null);
  await page.route('**/auth/v1/authorize**', (route) => route.fulfill({ body: 'Google' }));
  await page.getByTestId('settings-button').click();
  await page.getByTestId('sign-in').click();
  await page.waitForURL('**/auth/v1/authorize**');
  const params = new URL(page.url()).searchParams;
  expect(params.get('provider')).toBe('google');
  expect(params.get('redirect_to')).toBe('http://localhost:5174/');
  expect(params.get('prompt')).toBe('select_account');
  expect(params.get('code_challenge')).toBeTruthy();

  await page.goto('/?error=access_denied&error_description=Denied');
  await expect(page.getByTestId('sync-notice')).toContainText('Signing in did not work');
  await expect(page.getByTestId('album-name-input')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('album-name-input')).toBeVisible();
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);
});

test('returning from Google signs in, and opens the app as a visit of its own', async ({ user, openDevice }) => {
  const { page } = await openDevice(null, phone);
  // Google and the callback of Supabase can't run here, so they are replaced from the redirect on.
  await page.route('**/auth/v1/authorize**', (route) => route.fulfill({
    status: 302, headers: { location: 'http://localhost:5174/?code=test-code' },
  }));
  await page.route('**/auth/v1/token?grant_type=pkce', (route) => route.fulfill({
    json: user.session, headers: { 'access-control-allow-origin': '*' },
  }));
  const visits: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && !request.redirectedFrom()) visits.push(new URL(request.url()).pathname);
  });
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-account').tap();
  await page.getByTestId('sign-in').tap();
  await page.waitForURL('**/m');
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-account').tap();
  await expect(page.getByTestId('account-email')).toHaveText(user.email);
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);
  expect(visits.at(-1)).toBe('/edit');
});

test('an album made on one device appears and updates on another', async ({ user, openDevice }) => {
  const laptop = (await openDevice(user)).page;
  await createAlbum(laptop, 'Trip');
  await addFrame(laptop);
  await expectStatus(laptop, 'synced');

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Trip');
  await openAlbum(other, 'Trip');
  await expect.poll(() => countFrames(other)).toBe(1);
  await expectStatus(other, 'synced');

  // Opening it is not a change.
  await other.waitForTimeout(2000);
  const [{ rev }] = await getServerAlbums(user);
  await focusWindow(other);
  await other.waitForTimeout(1000);
  expect((await getServerAlbums(user))[0].rev).toBe(rev);

  await addFrame(other);
  await expectStatus(other, 'synced');
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(2);
  await focusWindow(laptop);
  await expect.poll(() => countFrames(laptop)).toBe(2);

  await addFrame(laptop);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(3);
  expect(await getServerAlbums(user)).toHaveLength(1);
  await expect(laptop.getByTestId('sync-notice')).toHaveCount(0);
});

test('after a failed sign-in on a phone, the message does not cover the button to try again', async ({ openDevice }) => {
  const { page } = await openDevice(null, phone);
  await page.goto('/?error=access_denied&error_description=Denied');
  await expect(page.getByTestId('sync-notice')).toContainText('Signing in did not work');
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-account').tap();
  await page.route('**/auth/v1/authorize**', (route) => route.fulfill({ body: 'Google' }));
  await page.getByTestId('sign-in').tap({ timeout: 5000 });
  await page.waitForURL('**/auth/v1/authorize**');
});

test('albums from before signing in stay on the device unless the user uploads them', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await createAlbum(page, 'Before');
  await addFrame(page);
  await page.waitForTimeout(1500); // Saved
  await signInOn(page, user);
  await page.getByTestId('local-upload-later').click();
  await expectStatus(page, 'local');
  await addFrame(page);
  await createAlbum(page, 'After');
  await expectStatus(page, 'synced');
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['After']);
});

test('changes made offline are sent once there is a connection', async ({ user, openDevice }) => {
  const { page, setOffline } = await openDevice(user);
  await createAlbum(page, 'Train');
  await expectStatus(page, 'synced');

  await setOffline(true);
  await addFrame(page);
  await expectStatus(page, 'waiting');
  await createAlbum(page, 'Tunnel');
  await expectStatus(page, 'waiting');
  expect((await getServerAlbums(user)).map(({ name, frames }) => [name, frames])).toEqual([['Train', 0]]);

  await setOffline(false);
  await expectStatus(page, 'synced');
  expect((await getServerAlbums(user)).map(({ name, frames }) => [name, frames])).toEqual([['Train', 1], ['Tunnel', 0]]);
});

test('changes are sent after the app was closed while the server was unreachable', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await page.route('**/rest/v1/**', (route) => route.abort());
  await createAlbum(page, 'Closed');
  await expectStatus(page, 'waiting');
  await page.unroute('**/rest/v1/**');
  await page.reload();
  await expectStatus(page, 'synced');
  expect((await getServerAlbums(user)).map(({ name }) => name)).toEqual(['Closed']);
});

test('changes on two devices are both kept', async ({ user, openDevice }) => {
  const laptop = await openDevice(user);
  await createAlbum(laptop.page, 'Shared');
  await expectStatus(laptop.page, 'synced');
  const tablet = await openDevice(user);
  await expect.poll(() => listAlbumNames(tablet.page)).toContain('Shared');
  await openAlbum(tablet.page, 'Shared');

  await tablet.setOffline(true);
  await addFrame(tablet.page);
  await expectStatus(tablet.page, 'waiting');
  await addFrame(laptop.page);
  await addFrame(laptop.page);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(2);

  await tablet.setOffline(false);
  await expect(tablet.page.getByTestId('sync-notice')).toContainText('Shared (conflict copy)');
  // The editor shows the server's version, and the copy has this device's.
  await expect(tablet.page.getByTestId('album-name-input')).toHaveValue('Shared');
  await expect.poll(() => countFrames(tablet.page)).toBe(2);
  await expect.poll(async () => (await getServerAlbums(user)).map(({ name, frames }) => [name, frames]))
    .toEqual([['Shared', 2], ['Shared (conflict copy)', 1]]);
  await tablet.page.getByTestId('sync-notice-dismiss').click();
  await openAlbum(tablet.page, 'Shared (conflict copy)');
  await expect.poll(() => countFrames(tablet.page)).toBe(1);

  await focusWindow(laptop.page);
  await expect.poll(() => listAlbumNames(laptop.page)).toContain('Shared (conflict copy)');
  await expect.poll(() => countFrames(laptop.page)).toBe(2);
});

test('a save whose answer got lost is not a conflict', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await createAlbum(page, 'Flaky');
  await expectStatus(page, 'synced');

  let lost = 0;
  await page.route('**/rpc/save_album', async (route) => {
    await route.fetch();
    lost++;
    await route.abort();
  });
  await addFrame(page);
  await expect.poll(() => lost).toBeGreaterThan(0);
  await addFrame(page);
  await page.unroute('**/rpc/save_album');
  await focusWindow(page);
  await expectStatus(page, 'synced');
  expect((await getServerAlbums(user)).map(({ name, frames }) => [name, frames])).toEqual([['Flaky', 2]]);
  await expect(page.getByTestId('sync-notice')).toHaveCount(0);
});

test('a second tab with an old version does not overwrite the new one', async ({ user, openDevice }) => {
  const { page: first } = await openDevice(user);
  await createAlbum(first, 'Tabs');
  await expectStatus(first, 'synced');
  const second = await first.context().newPage();
  await second.goto('/');
  await expect(second.getByTestId('album-name-input')).toHaveValue('Tabs');
  // This tab never syncs, so it does not notice that the album is replaced.
  await second.route('**/rest/v1/**', (route) => route.abort());

  const other = (await openDevice(user)).page;
  await expect.poll(() => listAlbumNames(other)).toContain('Tabs');
  await openAlbum(other, 'Tabs');
  await addFrame(other);
  await addFrame(other);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(2);
  await focusWindow(first);
  await expect.poll(() => countFrames(first)).toBe(2);

  await addFrame(second);
  await expect(second.getByTestId('sync-notice')).toContainText('Tabs (conflict copy)');
  await expect.poll(() => countFrames(second)).toBe(2);
  await focusWindow(first);
  await expect.poll(async () => (await getServerAlbums(user)).map(({ name, frames }) => [name, frames]))
    .toEqual([['Tabs', 2], ['Tabs (conflict copy)', 1]]);
});

test('deleting an album deletes it everywhere, unless another device has changed it', async ({ user, openDevice }) => {
  const laptop = await openDevice(user);
  await createAlbum(laptop.page, 'Kept');
  await createAlbum(laptop.page, 'Unwanted');
  await expectStatus(laptop.page, 'synced');
  const other = await openDevice(user);
  await expect.poll(() => listAlbumNames(other.page)).toEqual(expect.arrayContaining(['Kept', 'Unwanted']));
  await openAlbum(other.page, 'Unwanted');

  const deleteAlbum = async (page: typeof laptop.page, name: string) => {
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('.album-selector-toggle').click();
    await page.getByRole('button', { name: `Delete ${name}` }).click();
    await expect(page.getByTestId('album-list-item').filter({ hasText: name })).toHaveCount(0);
    await page.locator('.album-selector-toggle').click();
  };
  await deleteAlbum(laptop.page, 'Unwanted');
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Unwanted')?.deleted_at).toBeTruthy();
  await focusWindow(other.page);
  await expect(other.page.getByTestId('album-name-input')).not.toHaveValue('Unwanted');
  await expect.poll(() => listAlbumNames(other.page)).not.toContain('Unwanted');

  await openAlbum(other.page, 'Kept');
  await laptop.setOffline(true);
  await deleteAlbum(laptop.page, 'Kept');
  await addFrame(other.page);
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Kept')?.frames).toBe(1);
  await laptop.setOffline(false);
  await expect.poll(() => listAlbumNames(laptop.page)).toContain('Kept');
  // It can be edited again after coming back.
  await openAlbum(laptop.page, 'Kept');
  await addFrame(laptop.page);
  await expect.poll(async () => (await getServerAlbums(user)).find(({ name }) => name === 'Kept')?.frames).toBe(2);
});

test('changes to an album that was deleted elsewhere are kept as a copy', async ({ user, openDevice }) => {
  const { page, setOffline } = await openDevice(user);
  await createAlbum(page, 'Gone');
  await expectStatus(page, 'synced');
  await setOffline(true);
  await addFrame(page);
  const [{ id, rev }] = await getServerAlbums(user);
  await user.client.rpc('delete_album', { p_id: id, p_expected_rev: rev }).throwOnError();
  await setOffline(false);
  await expect(page.getByTestId('sync-notice')).toContainText('Gone (conflict copy)');
  await expect.poll(async () => (await getServerAlbums(user)).map(({ name, frames, deleted_at }) => [name, frames, !!deleted_at]))
    .toEqual([['Gone', 0, true], ['Gone (conflict copy)', 1, false]]);
  await expect.poll(() => listAlbumNames(page)).not.toContain('Gone');
});

test('an account that is not enabled can keep working on the device', async ({ openDevice }) => {
  const stranger = await createUser({ isAllowed: false });
  const { page } = await openDevice(stranger);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('account-not-enabled')).toContainText('not enabled for this account');
  await page.keyboard.press('Escape');
  await createAlbum(page, 'Local');
  await addFrame(page);
  await expectStatus(page, 'local');
  await page.reload();
  await expect(page.getByTestId('album-name-input')).toHaveValue('Local');
  expect(await getServerAlbums(stranger)).toEqual([]);
});

test('signing out can clear synced albums from the device', async ({ user, openDevice }) => {
  const { page } = await openDevice(null);
  await createAlbum(page, 'Mine');
  await signInOn(page, user);
  await createAlbum(page, 'Synced');
  await expectStatus(page, 'synced');
  await addFrame(page);

  page.on('dialog', (dialog) => dialog.accept());
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('account-email')).toHaveText(user.email);
  await page.getByTestId('sign-out-and-clear').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await listAlbumNames(page)).not.toContain('Synced');
  expect(await listAlbumNames(page)).toContain('Mine');
  // The last change was sent first.
  expect((await getServerAlbums(user)).map(({ name, frames }) => [name, frames])).toEqual([['Synced', 1]]);

  // And they come back, still editable.
  await signInOn(page, { ...user, session: await renewSession(user) });
  await expect.poll(() => listAlbumNames(page)).toContain('Synced');
  await openAlbum(page, 'Synced');
  await addFrame(page);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(2);
});

test('clearing the device keeps albums with changes that are not synced', async ({ user, openDevice }) => {
  const { page, setOffline } = await openDevice(user);
  await createAlbum(page, 'Unsent');
  await expectStatus(page, 'synced');
  await setOffline(true);
  await addFrame(page);
  await expectStatus(page, 'waiting');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByTestId('settings-button').click();
  await page.getByTestId('sign-out-and-clear').click();
  await expect(page.getByTestId('account-message')).toContainText('1 album was kept');
  await page.keyboard.press('Escape');
  expect(await listAlbumNames(page)).toContain('Unsent');
});

test('a phone continues an album, and typing is not interrupted by a new version', async ({ user, openDevice }) => {
  const laptop = (await openDevice(user)).page;
  await createAlbum(laptop, 'Phone');
  await expectStatus(laptop, 'synced');

  const { page } = await openDevice(user, phone);
  await expect.poll(() => listAlbumNames(page)).toContain('Phone');
  await openAlbum(page, 'Phone');
  await expectStatus(page, 'synced');
  await page.getByTestId('mobile-menu').tap();
  await page.getByTestId('mobile-account').tap();
  await expect(page.getByTestId('account-email')).toHaveText(user.email);
  await page.getByTestId('mobile-account-sheet-close').tap();

  await page.getByTestId('mobile-spread-open').first().tap();
  await expectStatus(page, 'synced');
  await page.getByTestId('mobile-tool-text').tap();
  await expect(page.getByTestId('mobile-text-field')).toBeFocused();
  await page.keyboard.type('Hello');
  await addFrame(laptop);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(1);
  await focusWindow(page);
  await page.waitForTimeout(1000);
  await page.keyboard.type(' there');
  await expect(page.getByTestId('mobile-text-field')).toContainText('Hello there');
  await page.getByTestId('mobile-text-sheet-close').tap();

  await expect(page.getByTestId('sync-notice')).toContainText('Phone (conflict copy)');
  await expect.poll(async () => (await getServerAlbums(user)).map(({ name }) => name)).toEqual(['Phone', 'Phone (conflict copy)']);
});

test('an album that a newer version of the app has changed asks to reload, and nothing is lost', async ({ user, openDevice }) => {
  const { page } = await openDevice(user);
  await createAlbum(page, 'Trip');
  await addFrame(page);
  await createAlbum(page, 'Other');
  await expectStatus(page, 'synced');
  await openAlbum(page, 'Trip');

  const [, { id, rev }] = await getServerAlbums(user);
  const row = () => admin.from('albums').select('rev, data').eq('owner_id', user.id).eq('id', id).single().throwOnError();
  const { data } = (await row()).data;
  const newer = { ...data, settings: { ...data.settings, fromTheFuture: true } };
  await admin.from('albums').update({ data: newer, rev: rev + 1, save_id: null }).eq('owner_id', user.id).eq('id', id).throwOnError();

  await focusWindow(page);
  await expect(page.getByTestId('update-notice')).toContainText('“Trip” was saved by a newer version of the app');
  await expectStatus(page, 'failed');

  // Later changes stay on this device, and other albums still sync.
  await page.getByTestId('update-dismiss').click();
  await addFrame(page);
  await focusWindow(page);
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('update-notice')).toHaveCount(0);
  expect(await countFrames(page)).toBe(2);
  expect((await row()).data).toEqual({ rev: rev + 1, data: newer });
  await openAlbum(page, 'Other');
  await addFrame(page);
  await expect.poll(async () => (await getServerAlbums(user))[0].frames).toBe(1);
});
