# Database Directory (`src/db`)

## Purpose
Manages persistent client-side storage using **IndexedDB** via the **Dexie.js** library. It handles albums, settings, and Assets (image bytes).

## Key Logic
- **Singleton Instance**: The database is accessed via a singleton instance `db` exported from `index.ts`.
- **Helpers**: specialized objects (`albumDB`, `settingsDB`, `assetDB`) abstract raw Dexie operations.
- **Caching**: Spread thumbnails are now managed by the **Service Worker** via the Browser Cache API, using `versionId` for invalidation. IndexedDB is only used to fetch raw album data for rendering.
- **Assets**: The `assets` table is keyed by Asset ID and holds the original, preview, and thumbnail blobs. Record types and size fallback live in `assetTypes.ts`. `syncedTo` lists the accounts whose server storage has the asset; phones then drop `original`, so always expect it to be missing. `pickedFile` is a HEIC file that waits for its upload.
- **Pending photos**: Records with a `pending-` ID hold a small version while the server imports the original. `pending.replacedBy` tells what took its place, and the service worker follows it. See `services/sync/pendingPhotos.ts`.
- **Legacy uploads**: `uploadedImages` holds uploads from before Asset IDs. Only `services/assetMigration.ts` moves records out of it; the service worker reads it as a fallback. An asset's `legacyIds` lists the upload IDs it replaced.
- **Album sync**: `albumSync` records which albums belong to an account, the server revision each one is based on, and whether it has changes the server lacks. Albums without a record are only on this device. Every helper in `albumSyncDB` is one transaction, because the user can edit in between.
- **Trash**: `albumDB.delete` moves an album to `trash`, together with its sync record. A synced album leaves it again once the server has the deletion, because the server's trash takes over. Others are deleted for good after 30 days.
- **`origin`**: Changes when another device's version replaces an album. `albumDB.save` refuses a save based on an older origin, so a tab that still shows the old version can't overwrite the new one.
- **`rawReader.ts`**: Dexie-free, read-only access for the service worker. It closes its connection after each read, because an open one would block schema upgrades.

## Rules of Engagement
- **Do** use the helper objects (`albumDB`, etc.) instead of accessing `db` tables directly when possible.
- **Do** handle asynchronous operations; all DB calls return Promises.
- **Do** store image bytes with `assetDB.addIfAbsent`; the same bytes always have the same ID and are stored once.
- **Do** keep `rawReader.ts` in step with table names and keys when changing the schema.
- **Do not** delete image blobs that an album uses, including albums in the trash and the undo history of the open album. `services/assetUsage.ts` finds what is used. Only `services/sync/assetCleanup.ts` deletes unused ones, apart from `markSynced` and `deleteSynced`, which only touch what the server has.
- **Do not** store large non-serializable objects directly; convert to JSON or Blobs first.
