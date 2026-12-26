# Server (`supabase/`, `netlify/`)

## Database
- `migrations/` is the schema and the access rules. The owner applies it to the real projects with `supabase db push`, so never change a migration that has been merged: add a new one.
- `config.toml` is only for the local Supabase. Its ports differ from the defaults, so that it can run next to another project.
- `supabase link` also changes the version of the local Postgres. Run `supabase unlink` after `db push`, before running the tests.

### Access rules
- Clients can only read their own rows, and only while their address is in `allowed_emails`. `is_allowed()` checks that, and that the account has no other way to sign in than Google.
- Clients can't write to tables. Every write is a `security definer` function that starts with `require_allowed_user()` and filters by that owner. Set `search_path = ''` in it, and revoke it from `public`, because Postgres lets everybody run new functions.
- `album_asset_ids` must find the same assets as `collectAssetIds` (`src/utils/albumAssets.ts`).

### Google Photos
- `google_connections`, `import_jobs` and `import_items` are only for functions. Clients can't even read their own rows.
- Tokens are encrypted by `netlify/lib/tokenCrypto.ts`. Never log one, and only send them to Google (`isGoogleAddress`). Only `google-picked` returns one: the user's own short-lived access token, never the refresh token.
- `google-import-background` waits for the end of picking, stores the photos and adds them to the album (`netlify/lib/albumImport.ts`), so the app can be closed after the first call of `google-import`. A job is only `done` when the album has them.
- Only `save_import` may change an album on the server. It sets `albums.imported`, which tells devices that they can add the photos to their own changes. Any other write to `data` would cause conflict copies.
- One run at a time works on a job: `claimJob` sets `run_id`, and a heartbeat keeps `updated_at` fresh. A job without a run, or without a sign of life for a minute, is started again by the next call of `google-import`.
- Jobs older than a week are deleted when the next import starts.

### Exports
- `export_jobs` and `export_items` are only for functions. A job has a copy of the spreads, so later edits don't change a running export.
- `export-run-background` works like the import: `netlify/lib/jobRuns.ts` lets one run at a time work on a job, and the next call of `export-list` starts a dead one again.
- Files are in the storage as `u/<owner>/exports/<job>.zip` or `.pdf`, and as `<job>/<position>` until that file is done. Delete them before the rows, or nobody finds them again.

### Share links
- `album_shares` has the code of an album's link. Knowing the code is the permission, so never log it. `unshare_album` and the trash delete it for good.
- `share-view` is the only function without an account. It answers what is on the pages (`toSharedSpreads`) with signed URLs of the 1024 px photos, never the image pool or originals. Check that before adding anything to its answer.
- `get_shared_album` also checks that the owner is still on the allow-list.

### Comments
- `album_comments` holds what people leave on a shared album. It is not part of the album document, so it causes no new revision, conflict copy, undo step or export.
- Visitors only use functions that take the link's code, and need to be on the allow-list. The table itself can only be read by the owner of the album.
- Comments stay when sharing stops or the album is in the trash. A trigger deletes them when it is purged.

### Trash and cleanup
- `deleted_at` puts an album in the trash. `purge_album` deletes its content for good, but keeps the row with `purged_at`: without it, devices would keep the album.
- Triggers on `album_assets` keep `assets.last_used_at` up to date. Albums in the trash still count as using their photos.
- `cleanup` runs daily, in production only, for at most 30 seconds (`netlify/lib/cleanup.ts`). It deletes albums after 30 days in the trash, exports and import jobs after 7 days, and photos that no album has used for 7 days. What is left over waits for the next day.
- An asset is `deleting` while its files are removed, and its row goes last. Never use or revive one in that state.
- `find_*` functions only select, for the dry run and the tests. Pass an owner in tests, because they run at the same time.
- Notes that only the cleanup needs go through `noteAsset`, which never makes an upload fail.

## Netlify Functions
- `netlify/functions/` has one file per endpoint. Shared code is in `netlify/lib/`, because every file in `functions/` becomes an endpoint.
- Wrap every function in `withAllowedUser`, which needs an account. Only `share-view` is open to everybody.
- Types shared with the app are in `src/types/server.ts`.
- Functions for Google Photos use `withGoogle`, which builds on `withAssets`.
- Functions for photos use `withAssets`, which adds the storage and a database client with **all** rights. Filter every query by `user.id`, and build storage paths only with `netlify/lib/storage.ts`.
- Photos are stored privately as `u/<owner>/<assetId>/{original,preview,thumb}`, plus `full` (a JPEG) for HEIC. Clients only get signed URLs for single objects.
- Names ending in `-background` make Netlify answer 202 at once and allow 15 minutes. The answer of such a function reaches nobody.
- `netlify/lib/derivatives.ts` must make the same smaller versions as `src/services/imageUploadService.ts`. `sharp` can't decode HEIC, so `heic-decode` does.
- `sharp` and `@napi-rs/canvas` have a native part, so they stay outside of the bundle (`external_node_modules` in `netlify.toml`). Only `spreadExport.ts` and `exportRun.ts` may import the canvas, because it is large.
- The canvas ignores weight and style when several files share a family name. `spreadExport.ts` therefore gives every font file a name of its own.
- Functions have 1 GB of memory. A 12x12 inch spread needs about 500 MB with 12 MP photos and 750 MB with 50 MP photos. Load one photo at a time.
- Tests never talk to Google: `scripts/google-server.mjs` stands in for it, through `TEST_GOOGLE_URL`.
- Tests call the functions directly (`e2e/server/access.spec.ts`) or through `scripts/functions-server.mjs`.
