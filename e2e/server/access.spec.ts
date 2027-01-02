import { randomUUID } from 'node:crypto';
import account from '../../netlify/functions/account';
import assetUrls from '../../netlify/functions/asset-urls';
import { collectAssetIds } from '../../src/utils/albumAssets';
import type { Album } from '../../src/types';
import { admin, createUser, expect, newClient, test, type TestUser } from './fixtures';

const document = (id: string, name = 'Trip') => ({ id, name, spreads: [], imagePool: [] });

const save = (user: Pick<TestUser, 'client'>, id: string, expectedRev = 0, data: object = document(id), saveId = randomUUID()) => (
  user.client.rpc('save_album', { p_id: id, p_data: data, p_expected_rev: expectedRev, p_save_id: saveId })
);

const callAccount = (token?: string, method = 'GET') => account(new Request('http://localhost/.netlify/functions/account', {
  method,
  headers: token ? { Authorization: `Bearer ${token}` } : {},
}));

test('an account that is not on the allow-list is refused by the database and the functions', async () => {
  const stranger = await createUser({ isAllowed: false });
  // An album from before the address was taken off the list.
  const id = randomUUID();
  await admin.from('albums').insert({ owner_id: stranger.id, id, name: 'Old', data: document(id) }).throwOnError();

  expect((await stranger.client.from('albums').select()).data).toEqual([]);
  expect((await save(stranger, randomUUID())).error?.code).toBe('42501');
  expect((await stranger.client.rpc('delete_album', { p_id: id, p_expected_rev: 1 })).error?.code).toBe('42501');
  const response = await callAccount(stranger.session.access_token);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'not-enabled' });
});

test('taking an address off the allow-list works at once', async ({ user }) => {
  const id = randomUUID();
  await save(user, id).throwOnError();
  await admin.from('allowed_emails').delete().eq('email', user.email).throwOnError();

  expect((await user.client.from('albums').select()).data).toEqual([]);
  expect((await callAccount(user.session.access_token)).status).toBe(403);
});

for (const providers of [['email'], ['google', 'email']]) {
  test(`an allowed address does not count for an account with the sign-in methods ${providers.join(' and ')}`, async () => {
    const impostor = await createUser({ providers });
    expect((await impostor.client.rpc('is_allowed')).data).toBe(false);
    expect((await save(impostor, randomUUID())).error?.code).toBe('42501');
  });
}

test('one user cannot read, change or detect the albums of another', async ({ user }) => {
  const other = await createUser();
  const id = randomUUID();
  await save(user, id).throwOnError();

  for (const table of ['albums', 'album_assets', 'assets']) {
    expect((await other.client.from(table).select()).data, table).toEqual([]);
  }
  // The same ID is a separate album for somebody else.
  const { data } = await save(other, id, 0, document(id, 'Mine')).throwOnError();
  expect(data).toMatchObject([{ saved: true, rev: 1 }]);
  await other.client.rpc('delete_album', { p_id: id, p_expected_rev: 1 }).throwOnError();
  const { data: rows } = await user.client.from('albums').select('name, rev, deleted_at').throwOnError();
  expect(rows).toEqual([{ name: 'Trip', rev: 1, deleted_at: null }]);
});

test('clients cannot write to tables, read the allow-list, or do anything signed out', async ({ user }) => {
  const id = randomUUID();
  await save(user, id).throwOnError();

  const denied = [
    await user.client.from('albums').update({ rev: 99 }).eq('id', id),
    await user.client.from('albums').delete().eq('id', id),
    await user.client.from('albums').insert({ owner_id: user.id, id: randomUUID(), name: 'x', data: {} }),
    await user.client.from('assets').insert({ owner_id: user.id, id: 'x', mime_type: 'image/png', bytes: 1 }),
    await user.client.from('allowed_emails').select(),
    await user.client.from('allowed_emails').insert({ email: 'more@example.com' }),
    await user.client.rpc('require_allowed_user'),
    await newClient().from('albums').select(),
    await newClient().rpc('is_allowed'),
    await save({ client: newClient() }, randomUUID()),
  ];
  expect(denied.map(({ error }) => error?.code)).toEqual(denied.map(() => '42501'));
});

test('saving checks the revision and recognizes a repeated save', async ({ user }) => {
  const id = randomUUID();
  const saveId = randomUUID();
  const first = await save(user, id, 0, document(id), saveId).throwOnError();
  expect(first.data).toMatchObject([{ saved: true, rev: 1 }]);
  const repeated = await save(user, id, 0, document(id), saveId).throwOnError();
  expect(repeated.data).toMatchObject([{ saved: true, rev: 1 }]);

  const outdated = await save(user, id, 0, document(id, 'Other')).throwOnError();
  expect(outdated.data).toMatchObject([{ saved: false, rev: 1, save_id: saveId, data: { name: 'Trip' } }]);
  const next = await save(user, id, 1, document(id, 'Other')).throwOnError();
  expect(next.data).toMatchObject([{ saved: true, rev: 2 }]);

  // Two devices at the same moment: only one of them wins.
  const both = await Promise.all([save(user, id, 2), save(user, id, 2)]);
  expect(both.map(({ data }) => data[0].saved).sort()).toEqual([false, true]);

  expect((await save(user, id, 3, document(randomUUID()))).error?.code).toBe('22023');
});

test('the server finds the same assets in an album as the app', async ({ user }) => {
  const id = randomUUID();
  const album = {
    ...document(id),
    imagePool: [{ assetId: 'sha256-pool' }, { assetId: 'sha256-both' }],
    spreads: [{
      elements: [
        { type: 'image', content: { assetId: 'sha256-both' } },
        { type: 'image', content: { assetId: 'sha256-page' } },
        { type: 'image', content: { assetId: null } },
        { type: 'text', content: { runs: [], assetId: 'not-an-asset' } },
      ],
    }],
  };
  const getAssets = async () => (
    (await user.client.from('album_assets').select('asset_id').throwOnError()).data!.map((row) => row.asset_id).sort()
  );
  await save(user, id, 0, album).throwOnError();
  expect(await getAssets()).toEqual([...collectAssetIds(album as unknown as Album)].sort());
  expect(await getAssets()).toEqual(['sha256-both', 'sha256-page', 'sha256-pool']);

  await save(user, id, 1, { ...album, spreads: [] }).throwOnError();
  expect(await getAssets()).toEqual(['sha256-both', 'sha256-pool']);
});

test('functions work without an image storage, and say so', async ({ user }) => {
  for (const name of ['R2_ENDPOINT', 'SUPABASE_SERVICE_ROLE_KEY']) {
    const value = process.env[name];
    delete process.env[name];
    try {
      expect(await (await callAccount(user.session.access_token)).json()).toMatchObject({ isStorageConfigured: false });
      const response = await assetUrls(new Request('http://localhost/', {
        method: 'POST', headers: { Authorization: `Bearer ${user.session.access_token}` }, body: '{"items":[]}',
      }));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'not-configured' });
    } finally {
      process.env[name] = value;
    }
  }
});

test('without the key for Google tokens, photos are imported on the device', async ({ user }) => {
  const key = process.env.GOOGLE_TOKEN_KEY;
  process.env.GOOGLE_TOKEN_KEY = 'c2hvcnQ=';
  try {
    expect(await (await callAccount(user.session.access_token)).json()).toMatchObject({ isStorageConfigured: true, googlePhotos: 'unavailable' });
  } finally {
    process.env.GOOGLE_TOKEN_KEY = key;
  }
});

test('functions check the token', async ({ user }) => {
  const response = await callAccount(user.session.access_token);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ email: user.email, isStorageConfigured: true, googlePhotos: 'disconnected', googleAlbums: 'disconnected', canExport: true });
  expect((await callAccount()).status).toBe(401);
  expect((await callAccount('not-a-token')).status).toBe(401);
  expect((await callAccount(user.session.access_token, 'POST')).status).toBe(405);

  await user.client.auth.signOut();
  expect((await callAccount(user.session.access_token)).status).toBe(401);
});
