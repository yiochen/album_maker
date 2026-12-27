# Sources Directory (`src/sources`)

## Purpose
Manages integration with external image providers (e.g., Google Photos, local files) via a plugin architecture.

## Key Logic
- **`PhotoSource` Interface**: Defined in `types.ts`. All sources must implement this interface to provide authentication and fetching. Every `SourceImage` and `PoolImage` carries an `assetId`, never a URL.
- **Registry**: `index.ts` maintains a registry of available sources. New sources must be registered here to be accessible in the UI.
- **Current Providers**:
  - `dummy-colors`: deterministic local test images. Not offered in production (`VITE_HAS_DUMMY_SOURCE` in `vite.config.ts`). Their `dummy-<hex>-<w>x<h>` IDs describe the image, and the service worker generates the bytes, so nothing is stored.
  - `uploaded`: lists assets the user uploaded from IndexedDB.
  - `google-photos`: remote provider via Google Photos API. For synced albums the server imports them (`src/services/sync/googleImport.ts`). Otherwise a worker downloads the originals and stores them as assets; each photo is reported once it is fully saved.

- **Videos**: only Google Photos has them. They become stills. With the server, other frames can be chosen later (`src/services/sync/AGENTS.md`).
- **Photos that changed at their source**: importing a photo again under the same `sourceImageId` but with another `assetId` replaces it in the image pool, and `src/services/photoUpdate.ts` replaces it on the pages in one undo step. For imports on the server, the server does the same (`src/utils/importedPhotos.ts`). The app can't look for changes by itself: Google only shows apps the photos that are picked, when they are picked.

## Rules of Engagement
- **Do** implement the `PhotoSource` interface completely for any new source.
- **Do** register new sources in `index.ts`.
- **Do** handle authentication flow within the source implementation.
- **Do** open at most one window per tap. Browsers block the second one. Sources with their own photo picker implement `PickerSource`: `connect()` only signs in, and the UI asks for another tap before `openPicker()`.
- **Do** throw `SourceUserError` for failures the user can fix. Its message is shown as it is.
- **Do** store image bytes as an Asset before returning an image, and get URLs from `assetUrl()` in `src/utils/assets.ts`.
- **Do** provide `width`/`height` when available; these are used for sizing and low-resolution print warnings.
- **Do not** expose private API keys or secrets in the client-side code (use environment variables or proxy services if needed).
