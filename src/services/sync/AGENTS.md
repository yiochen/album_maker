# Sync Directory (`src/services/sync`)

## Purpose
Signs in with Google and keeps albums and their photos the same on all devices of an account. IndexedDB is the working copy; nothing in the editor waits for the server.

## Structure
- **`supabaseClient.ts`**: Whether a server is configured, and the client, which is only loaded when needed.
- **`serverApi.ts`**: Typed calls to the database. Throws `ServerUnavailableError` when trying again later can help.
- **`albumSync.ts`**: One sync: sends local changes, then gets those of other devices.
- **`syncService.ts`**: Account state, and when to sync (after changes, on start, focus and reconnect, every minute, with backoff). One tab at a time, through a Web Lock.
- **`assetApi.ts`**: Typed calls to the Netlify Functions, and the upload to the storage.
- **`assetSync.ts`**: Uploads the photos of synced albums, a few at a time. Runs after every sync.
- **`assetUrls.ts`**: Gives the service worker signed URLs for photos that are not on this device, and bumps `imageVersion` when photos arrive that were missing.
- **`localUpload.ts`**, **`uploadBatch.ts`**: Upload of albums from before signing in, which the user picks, and what they chose for it (Wi-Fi only).
- **`googleImport.ts`**: Imports from Google Photos on the server, and decides whether the server or this device does it.
- **`pendingImports.ts`**: The list of imports that this device still follows.
- **`pendingPhotos.ts`**: Small versions of picked photos, which stand in until the server has the originals.
- **`serverExport.ts`**: Starts and lists exports on the server. It first waits until the server has the album and its photos as they are here. An export can also go to a new album in Google Photos (see below).
- **`trash.ts`**: The trash of the server and of this device as one list: restore, delete forever, expiry.
- **`assetCleanup.ts`**: Deletes photos on this device that nothing uses any more, and notices when the server has deleted one that is still needed.
- **`editHold.ts`**: Postpones syncing while something on screen depends on the open album.

## How a change travels
1. `albumStorage.saveAlbum` stores it and gives the album a new `localVersion`. New albums get a sync record if an enabled account is signed in.
2. `albumSync.ts` sends it with the revision it is based on. The server saves it only if that is still the current one.
3. If not, the local version becomes a conflict copy and the server's version takes its place. If only imports on the server have changed the album, their photos are added to the local version instead (`rebase`).
4. `useAlbumSync` shows the stored version if the open album was replaced.

## How a photo travels
1. What is left to upload follows from IndexedDB: photos of synced albums whose record lacks the account in `syncedTo`. There is no separate queue to keep in step.
2. `asset-upload` answers with an upload URL, or that the server already has the photo. The browser sends the original directly to the storage.
3. `asset-commit` starts `asset-process-background`, which checks the hash, makes the preview and thumbnail, and marks the asset `ready`.
4. `markSynced` records it. In the phone layout it also drops the original, and only then.
5. On other devices, `src/remoteAssets.ts` in the service worker gets missing sizes. It keeps previews and thumbnails in a cache, but not originals.

## How an album is deleted
1. It goes to the `trash` table on this device, and its sync record gets `isDeleted`.
2. The next sync sends changes that the server lacks, and then the deletion. From then on it is in the trash of the server, for all devices, and leaves the one here. If another device has changed the album too, that version comes back, and unsent changes stay in the trash here as a conflict copy.
3. After 30 days, or with "Delete forever", the server drops the content but keeps the row, so that devices that were away learn about it.
4. The server deletes photos a week after the last album stopped using them. `checkServerAssets` compares once an hour: photos without use are deleted here too, and others are uploaded again.

## How a local album is uploaded
1. The user is asked once per device and account, right after the app opens. Later, the entry is in the account panel.
2. `startUpload` gives the album a sync record with `upload: 'photos'`. `albumSync.ts` does not send it yet.
3. Once its photos are uploaded or given up, it becomes `upload: 'album'` and is sent like a new album. If the server has other content under that ID, the local version becomes a conflict copy.
4. `upload` is removed when the server has the album and every photo. Until then phones keep all its originals. When no album has it any more, the user is told.

## How a photo from Google Photos travels
1. The server does it if it is set up for that and the open album is synced (or still empty). Otherwise the device imports, as without an account.
2. `google-connect` keeps the tokens, encrypted. `google-session` opens a picker session with them.
3. The app calls `google-import` with the session until it is `done`. The first call starts `google-import-background`, which waits for the end of picking and adds the photos to the album on the server. The app can be closed then. Later calls tell the progress, and start it again if it has died.
4. While the album is open, the device adds the photos by itself, so that they appear one by one and an update can be undone. `followedImports.ts` keeps the server's version away meanwhile. Running imports are listed in `settingsDB`, and resumed after a reload or when the album is opened again. One tab at a time, through a Web Lock.

5. Meanwhile, `google-picked` gives the device the addresses of the picked photos and a short-lived token. With these it gets 1024 px versions straight from Google, which takes a second or two instead of minutes, and adds them under `pending-` Asset IDs. Photos that the album has already are left to the import. If any of this fails, the photos come with the import.
6. When the server has an original, `noteOriginals` records its ID and `settlePendingPhotos` puts it in the place of the pending one: in the open album (not an undo step), in the other stored albums, and in the trash. If an original can't be imported, the small version becomes a photo of its own, and the user is told.

## How an export gets into Google Photos
1. It needs more access than importing: `ADD_SCOPE`, which only allows adding. `connectGoogleAlbums` asks for it when it is needed first, and `google_connections.scopes` notes what was allowed. `googleAlbums` in the sync store tells whether it is there.
2. The pages are drawn like for a ZIP, but always at full JPEG quality or as PNG. Each has a time in its EXIF data that is one second after the page before, so that they stay in order where photos are sorted by time.
3. `netlify/lib/googleExport.ts` then makes a new album and adds the pages in order. Every export makes a new album: the app never changes or deletes anything at Google, and can't share the album either.

## How a video from Google Photos travels
1. The import treats it like a photo, with Google's still as the original. `video` in the answers has its ID and frame rate.
2. Once the album has all stills, `google-video-background` copies the videos: first the small versions, then the full ones. The app can be closed. `netlify/lib/videos.ts` has the details. The small version is not documented by Google, so everything has to work without it.
3. `VideoFramePicker` asks `video-urls` for the video, and plays the small version once to collect pictures for dragging (`src/services/videoFrames.ts`). The device takes the chosen frame from the full version and stores it as a photo of its own, which is uploaded like any other.
4. Every picture has its own frame (`content.video.time`), so one video can show several moments. Importing the video again leaves chosen frames alone, and keeps the still it had.
5. The cleanup deletes a video like a photo, a week after no album refers to it. If a copy fails, its record is deleted, and picking the video again tries again.

## Rules of Engagement
- **Never** send an album with `pending-` Asset IDs to the server. Only this device knows them. `startSave` refuses to, and exports wait or tell the user.
- **Never** store or log the token from `google-picked`, and only send it to the addresses that came with it. It is the only one that the browser gets.
- **Never** overwrite or delete an album with unsynced changes. Check it in the same transaction that writes.
- **Never** treat an album that the server does not list as deleted. Only `deleted_at` means that.
- **Do** send `localVersion` as the save ID. It tells a lost answer from a real conflict.
- Albums from before signing in are not synced until the user uploads them. One that was still empty is synced once something is added to it.
- **Never** drop a local original before the server says `ready` for this account.
- **Do** use `imageVersion` as the `key` of images that show assets, so that they load again when a photo arrives.
- Without an image storage on the server, `arePhotosSynced` is false and photos stay local. That is not an error.

## Tests
`e2e/server/` runs with `npm run test:server` against a local Supabase, the Netlify Functions on port 5175 and a dev server on port 5174. The storage of the local Supabase stands in for Cloudflare R2. Every test makes its own user.
