# Database Directory (`src/db`)

## Purpose
Manages persistent client-side storage using **IndexedDB** via the **Dexie.js** library. It handles albums, settings, and Assets (image bytes).

## Key Logic
- **Singleton Instance**: The database is accessed via a singleton instance `db` exported from `index.ts`.
- **Helpers**: specialized objects (`albumDB`, `settingsDB`, `assetDB`) abstract raw Dexie operations.
- **Caching**: Spread thumbnails are now managed by the **Service Worker** via the Browser Cache API, using `versionId` for invalidation. IndexedDB is only used to fetch raw album data for rendering.
- **Assets**: The `assets` table is keyed by Asset ID and holds the original, preview, and thumbnail blobs. Record types and size fallback live in `assetTypes.ts`.
- **Legacy uploads**: `uploadedImages` holds uploads from before Asset IDs. Only `services/assetMigration.ts` moves records out of it; the service worker reads it as a fallback. An asset's `legacyIds` lists the upload IDs it replaced.
- **`rawReader.ts`**: Dexie-free, read-only access for the service worker. It closes its connection after each read, because an open one would block schema upgrades.

## Rules of Engagement
- **Do** use the helper objects (`albumDB`, etc.) instead of accessing `db` tables directly when possible.
- **Do** handle asynchronous operations; all DB calls return Promises.
- **Do** store image bytes with `assetDB.addIfAbsent`; the same bytes always have the same ID and are stored once.
- **Do** keep `rawReader.ts` in step with table names and keys when changing the schema.
- **Do not** delete image blobs automatically. `services/assetUsage.ts` reports unreferenced assets, and nothing removes them yet.
- **Do not** store large non-serializable objects directly; convert to JSON or Blobs first.
