# Sync Directory (`src/services/sync`)

## Purpose
Signs in with Google and keeps albums the same on all devices of an account. IndexedDB is the working copy; nothing in the editor waits for the server.

## Structure
- **`supabaseClient.ts`**: Whether a server is configured, and the client, which is only loaded when needed.
- **`serverApi.ts`**: Typed calls to the database. Throws `ServerUnavailableError` when trying again later can help.
- **`albumSync.ts`**: One sync: sends local changes, then gets those of other devices.
- **`syncService.ts`**: Account state, and when to sync (after changes, on start, focus and reconnect, every minute, with backoff). One tab at a time, through a Web Lock.
- **`editHold.ts`**: Postpones syncing while something on screen depends on the open album.

## How a change travels
1. `albumStorage.saveAlbum` stores it and gives the album a new `localVersion`. New albums get a sync record if an enabled account is signed in.
2. `albumSync.ts` sends it with the revision it is based on. The server saves it only if that is still the current one.
3. If not, the local version becomes a conflict copy and the server's version takes its place.
4. `useAlbumSync` shows the stored version if the open album was replaced.

## Rules of Engagement
- **Never** overwrite or delete an album with unsynced changes. Check it in the same transaction that writes.
- **Never** treat an album that the server does not list as deleted. Only `deleted_at` means that.
- **Do** send `localVersion` as the save ID. It tells a lost answer from a real conflict.
- Albums from before signing in are not synced. #64 will offer to upload them.
- Photos are not synced yet (#63).

## Tests
`e2e/server/` runs with `npm run test:server` against a local Supabase and a dev server on port 5174. Every test makes its own user.
