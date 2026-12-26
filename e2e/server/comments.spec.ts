import { randomUUID } from 'node:crypto';
import { devices, type Page } from 'playwright/test';
import { getStorage } from '../../netlify/lib/storage';
import { admin, createUser, expect, expectStatus, listAlbumNames, newClient, openAlbum, signInOn, test, type TestUser } from './fixtures';
import { createPng, idOf } from './photos';

const phone = devices['Pixel 7'];
const settings = { pageWidth: 10, pageHeight: 10, unit: 'inch', isSquare: true, maxPages: 40 };

/** An album with a photo on the first page, a second spread, and a link. */
async function createSharedAlbum(user: TestUser, name = 'Trip') {
  const id = randomUUID();
  const photoId = randomUUID();
  const photo = await createPng(300, 300, 7);
  const assetId = idOf(photo);
  for (const size of ['original', 'preview', 'thumb'] as const) await getStorage().write(user.id, assetId, size, photo, 'image/png');
  await admin.from('assets').insert({ owner_id: user.id, id: assetId, mime_type: 'image/png', bytes: photo.length, status: 'ready' }).throwOnError();
  const spreads = [1, 2].map((index) => ({ id: randomUUID(), versionId: randomUUID(), pageIds: { left: `left-${index}`, right: `right-${index}` }, elements: [] as object[] }));
  const content = {
    assetId, sourceId: 'uploaded', sourceImageId: `${Date.UTC(2026, 4, 4, 12)}/lake.png`, takenOn: '2026-05-04',
    contentTransform: { zoom: 1, panX: 0.5, panY: 0.5 }, originalWidth: 300, originalHeight: 300,
  };
  spreads[0].elements.push({ id: photoId, type: 'image', box: { x1: 0.05, y1: 0.2, x2: 0.45, y2: 0.8 }, content });
  const toPoolImage = (day: number) => ({
    id: `day-${day}`, assetId, sourceId: 'uploaded', sourceImageId: `${Date.UTC(2026, 4, day, 12)}/${day}.png`,
    filename: `day-${day}.png`, mimeType: 'image/png', width: 300, height: 300, createdAt: Date.UTC(2026, 4, day, 12),
  });
  await user.client.rpc('save_album', {
    p_id: id, p_expected_rev: 0, p_save_id: randomUUID(),
    p_data: { id, name, settings, spreads, imagePool: [20, 21, 5].map(toPoolImage), createdAt: 1, updatedAt: 1 },
  }).throwOnError();
  const { data: code } = await user.client.rpc('share_album', { p_id: id }).throwOnError();
  return { id, code: code as string, photoId };
}

const add = (user: TestUser, code: string, comment: { page?: string; element?: string; kind?: string; body?: string; request?: string } = {}) => (
  user.client.rpc('add_shared_comment', {
    p_code: code, p_page_id: comment.page ?? 'left-1', p_element_id: comment.element ?? null,
    p_kind: comment.kind ?? 'text', p_body: comment.body ?? 'Nice', p_request: comment.request ?? null,
  })
);
const list = async (user: TestUser, code: string) => (await user.client.rpc('list_shared_comments', { p_code: code }).throwOnError()).data;

test('only people on the allow-list who have the link can read and leave comments', async ({ user }) => {
  const [wife, stranger] = await Promise.all([createUser(), createUser({ isAllowed: false })]);
  const { id, code } = await createSharedAlbum(user);
  expect((await add(wife, code)).data).toMatch(/-/);

  const [seenByWife] = await list(wife, code);
  expect(seenByWife).toMatchObject({ body: 'Nice', is_mine: true, is_done: false });
  expect((await list(user, code))[0]).toMatchObject({ is_mine: false, author_name: wife.email.split('@')[0] });
  expect(JSON.stringify(await list(user, code))).not.toContain(wife.email);

  for (const client of [newClient(), stranger.client]) {
    expect((await client.rpc('list_shared_comments', { p_code: code })).error?.code).toBe('42501');
    expect((await client.rpc('add_shared_comment', { p_code: code, p_page_id: 'x', p_element_id: null, p_kind: 'text', p_body: 'x' })).error?.code).toBe('42501');
    expect((await client.from('album_comments').select()).data ?? []).toEqual([]);
  }
  expect((await wife.client.rpc('find_shared_album', { p_code: code })).error?.code).toBe('42501');
  // Without the link, the table only shows them to the owner. Nobody can write to it.
  expect((await wife.client.from('album_comments').select()).data).toEqual([]);
  expect((await user.client.from('album_comments').select()).data).toHaveLength(1);
  expect((await user.client.from('album_comments').delete().eq('album_id', id)).error).not.toBeNull();
  expect((await add(wife, 'a'.repeat(24))).data).toBeNull();
  expect(await list(wife, 'a'.repeat(24))).toEqual([]);
});

test('people change their own comments, and only the owner marks them as done', async ({ user }) => {
  const wife = await createUser();
  const { code } = await createSharedAlbum(user);
  const { data: comment } = await add(wife, code, { body: 'Delete this page', request: 'delete-page' });
  const call = async (who: TestUser, name: string, args: object) => (await who.client.rpc(name, { p_id: comment, ...args }).throwOnError()).data;

  expect(await call(user, 'edit_comment', { p_body: 'x' })).toBe(false);
  expect(await call(user, 'delete_comment', {})).toBe(false);
  expect(await call(wife, 'set_comment_done', { p_is_done: true })).toBe(false);
  expect(await call(user, 'set_comment_done', { p_is_done: true })).toBe(true);
  expect((await list(wife, code))[0]).toMatchObject({ is_done: true, request: 'delete-page' });
  // The new text may ask for something else.
  expect(await call(wife, 'edit_comment', { p_body: 'Keep it' })).toBe(true);
  expect((await list(wife, code))[0]).toMatchObject({ body: 'Keep it', is_done: false, request: null });
  expect(await call(wife, 'delete_comment', {})).toBe(true);

  // Each emoji once per person and place.
  const heart = { kind: 'emoji', body: '❤️' };
  const first = await add(wife, code, heart);
  expect((await add(wife, code, heart)).data).toBe(first.data);
  await add(wife, code, { ...heart, element: 'photo' });
  await add(user, code, heart);
  expect(await list(wife, code)).toHaveLength(3);
  for (const body of ['', '  ', 'x'.repeat(1001)]) expect((await add(wife, code, { body })).error).not.toBeNull();
});

test('comments outlive the link, but not the album', async ({ user }) => {
  const wife = await createUser();
  const { id, code } = await createSharedAlbum(user);
  await add(wife, code);
  await user.client.rpc('unshare_album', { p_id: id }).throwOnError();
  expect(await list(wife, code)).toEqual([]);
  expect((await add(wife, code)).data).toBeNull();
  const count = async () => (await admin.from('album_comments').select('id').eq('album_id', id).throwOnError()).data!.length;
  expect(await count()).toBe(1);
  await user.client.rpc('delete_album', { p_id: id, p_expected_rev: 1 }).throwOnError();
  expect(await count()).toBe(1);
  await user.client.rpc('purge_albums', { p_ids: [id] }).throwOnError();
  expect(await count()).toBe(0);
});

const shot = async (page: Page, name: string) => {
  if (!process.env.SHOT) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${process.env.SHOT}/${name}.png` });
};

test('signing in for the comment tools comes back to the same page', async ({ user, browser, baseURL }) => {
  const wife = await createUser();
  const { code } = await createSharedAlbum(user);
  const context = await browser.newContext({ ...phone, baseURL });
  const page = await context.newPage();
  await page.goto(`/share#${code}`);
  await page.getByTestId('shared-next').tap();
  await expect(page.getByTestId('shared-position')).toHaveText('Page 2 of 4');
  await expect(page.getByTestId('shared-photo')).toHaveCount(0);

  const visited: string[] = [];
  await page.route('**/auth/v1/authorize**', (route) => {
    const target = new URL(new URL(route.request().url()).searchParams.get('redirect_to')!);
    visited.push(target.href);
    target.searchParams.set('code', 'from-google');
    return route.fulfill({ status: 302, headers: { location: target.href } });
  });
  await page.route('**/auth/v1/token?grant_type=pkce', (route) => route.fulfill({
    json: wife.session, headers: { 'access-control-allow-origin': '*' },
  }));
  await page.getByTestId('shared-comment-toggle').tap();
  await shot(page, 'c-signin');
  await page.getByTestId('shared-sign-in').tap();
  await expect(page.getByTestId('shared-comment-page')).toHaveText('Comment on page 2');
  await expect(page.getByTestId('shared-position')).toHaveText('Page 2 of 4');
  // The code of the link never leaves the browser.
  expect(visited).toEqual([`${baseURL}/share/`]);
  expect(new URL(page.url()).search).toBe('');
  expect(page.url()).toContain(`#${code}`);
  await context.close();
});

test('an account that is not on the allow-list is told so', async ({ user, browser, baseURL }) => {
  const stranger = await createUser({ isAllowed: false });
  const { code } = await createSharedAlbum(user);
  const context = await browser.newContext({ ...phone, baseURL });
  const page = await context.newPage();
  await page.goto(`/share#${code}`);
  await page.evaluate((session) => localStorage.setItem('album-maker-session', session), JSON.stringify(stranger.session));
  await page.reload();
  await page.getByTestId('shared-comment-toggle').tap();
  await expect(page.getByTestId('shared-not-allowed')).toBeVisible();
  await expect(page.getByTestId('shared-photo')).toHaveCount(0);
  await context.close();
});

test('comments go from the shared album to the phone editor and back', async ({ user, browser, baseURL, openDevice }) => {
  const wife = await createUser();
  const { code, photoId } = await createSharedAlbum(user);
  const context = await browser.newContext({ ...phone, baseURL });
  const visitor = await context.newPage();
  await visitor.goto(`/share#${code}`);
  await visitor.evaluate((session) => localStorage.setItem('album-maker-session', session), JSON.stringify(wife.session));
  await visitor.reload();

  await visitor.getByTestId('shared-photo').first().tap();
  await visitor.getByTestId('shared-emoji').first().tap();
  await expect(visitor.getByTestId('shared-emoji').first()).toHaveAttribute('aria-pressed', 'true');
  await visitor.getByTestId('shared-request-replace').tap();
  await expect(visitor.getByTestId('shared-comment')).toHaveCount(1);
  await visitor.getByTestId('shared-comment-text').fill('My eyes are closed');
  await visitor.getByTestId('shared-comment-send').tap();
  await expect(visitor.getByTestId('shared-comment')).toHaveCount(2);
  await shot(visitor, 'c-panel');
  await visitor.getByTestId('shared-panel-close').tap();
  await expect(visitor.getByTestId('comment-marker')).toContainText('💬 2');
  await shot(visitor, 'c-shared');
  await visitor.getByTestId('shared-next').tap();
  await expect(visitor.getByTestId('shared-comment-page')).toHaveText('Comment on page 2');
  await visitor.getByTestId('shared-next').tap();
  await expect(visitor.getByTestId('shared-comment-page')).toHaveText('Comment on page 3');
  await visitor.getByTestId('shared-comment-page').tap();
  await visitor.getByTestId('shared-request-delete-page').tap();
  await expect(visitor.getByTestId('shared-comment')).toHaveCount(1);

  const { page } = await openDevice(user, phone);
  await expect.poll(() => listAlbumNames(page)).toContain('Trip');
  await openAlbum(page, 'Trip');
  await expectStatus(page, 'synced');
  await page.getByTestId('mobile-spread-open').first().tap();
  await expect(page.getByTestId('mobile-comment-count')).toHaveText('3');
  await shot(page, 'c-editor');
  await page.getByTestId('comment-marker').tap();
  await expect(page.getByTestId('comment-thread')).toContainText('My eyes are closed');
  await shot(page, 'c-thread');
  await page.getByTestId('comment-request-replace').tap();
  // The one from the next day is ahead of the others, which come first in the pool.
  await expect(page.getByTestId('mobile-photo').first()).toHaveAttribute('aria-label', 'day-5.png');
  await page.getByTestId('mobile-photo').first().tap();
  await expect(page.getByTestId('mobile-photo-sheet')).toHaveCount(0);
  await page.getByTestId('comment-marker').tap();
  await page.getByTestId('comment-done').first().tap();

  // From the list to the other page, and what it asks for.
  await page.getByTestId('comment-all').tap();
  await expect(page.getByTestId('comment-list').locator(':scope > ul > li')).toHaveCount(2);
  await shot(page, 'c-list');
  await page.getByTestId('comment-go-to').filter({ hasText: 'Page 3' }).tap();
  await expect(page.getByTestId('mobile-page-title')).toContainText('p3');
  await page.getByTestId('comment-request-delete-page').tap();
  await expect(page.getByTestId('mobile-comments-sheet')).toHaveCount(0);
  await page.getByTestId('mobile-tool-comments').tap();
  await expect(page.getByTestId('comment-list')).toContainText('This page is no longer in the album');
  await page.getByTestId('comment-markers-toggle').uncheck();
  await page.getByTestId('mobile-comments-sheet-close').tap();
  await page.getByTestId('mobile-undo').tap();
  await expect(page.getByTestId('comment-marker')).toHaveCount(0);
  await expectStatus(page, 'synced');

  // Comments are not part of the album.
  const { data } = await admin.from('albums').select('data').eq('owner_id', user.id).eq('name', 'Trip').single().throwOnError();
  expect(JSON.stringify(data)).not.toContain('My eyes');
  expect(JSON.stringify(data)).toContain(photoId);
  await visitor.reload();
  await visitor.getByTestId('comment-marker').first().tap();
  await expect(visitor.getByTestId('shared-comment').first()).toContainText('✓ Done');
  await visitor.getByTestId('shared-comment-delete').last().tap();
  await expect(visitor.getByTestId('shared-comment')).toHaveCount(1);
  await context.close();
});

test('comments in the desktop editor', async ({ user, openDevice }) => {
  const wife = await createUser();
  const { code, photoId } = await createSharedAlbum(user);
  await add(wife, code, { element: photoId, body: 'Remove this photo', request: 'remove' });
  await add(wife, code, { page: 'right-2', body: 'So pretty' });

  const { page } = await openDevice(user);
  await expect(page.getByTestId('comments-button')).toHaveCount(0);
  await expect.poll(() => listAlbumNames(page)).toContain('Trip');
  await openAlbum(page, 'Trip');
  await expect(page.getByTestId('comments-button')).toContainText('2');
  await page.getByTestId('comment-marker').click();
  await expect(page.getByTestId('comments-dock')).toContainText('Remove this photo');
  await shot(page, 'c-desktop');
  await page.getByTestId('comment-request-remove').click();
  // An empty frame has nothing left to remove.
  await expect(page.getByTestId('comment-request-remove')).toHaveCount(0);
  await page.getByTestId('comment-done').click();
  await expect(page.getByTestId('comments-button')).toContainText('1');
  await expect(page.getByTestId('comment-marker')).toHaveCount(0);
  await page.getByTestId('comment-all').click();
  await page.getByTestId('comment-go-to').first().click();
  await expect(page.getByTestId('comment-marker')).toHaveCount(1);
  await expect(page.getByTestId('comments-dock')).toContainText('So pretty');
  await page.getByTestId('comments-close').click();
  await signInOn(page, user);
  await expect(page.getByTestId('comments-button')).toContainText('1');
});
