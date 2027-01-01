# Services Directory (`src/services`)

## Purpose
Contains pure business logic and external integrations, such as export generation and storage abstraction layers.

## Key Logic
- **Storage (`storage.ts`)**:
  - Album create/load/save. `parseAlbumDocument` migrates and schema-validates album JSON from any app version.
  - The schema has no room for unknown properties, so versions of the app from before a new one can't open albums that use it. They get a `NewerAlbumError` and ask the user to reload (`updateStore.ts`). Never drop what is unknown instead.
  - Debounced + immediate save flows for IndexedDB persistence.
  - Remembers what this tab loaded of each album. Changes to a version that another device has replaced go to a conflict copy.
- **Sync (`sync/`)**: See [sync/AGENTS.md](sync/AGENTS.md).
- **Image Upload (`imageUploadService.ts`)**:
  - Converts HEIC photos to JPEG in a worker (`heicConverter.ts`), with the same decoder as the server. iPhones since iOS 18 save HDR photos that older decoders refuse, so keep `libheif-js` up to date. `e2e/data/hdr.heic` is one, with the long header of an iPhone 18 Pro. Read EXIF data with `readExif` (`utils/exif.ts`), which `exifr` can't do for those by itself.
  - Computes the Asset ID from the picked file's bytes and reuses the asset if it is already stored.
  - Extracts metadata (EXIF), generates preview/thumbnail blobs, and writes the asset into IndexedDB. Sizes and qualities are in `src/utils/assetSizes.ts`, shared with the server.
- **Camera Info (`cameraInfo.ts`)**:
  - Reads aperture, exposure and so on from the original file when the details of a photo are shown, here or at the server. It is not stored in albums, so it is there for all photos. `utils/cameraInfo.ts` makes it readable.
- **Asset Migration (`assetMigration.ts`)**:
  - Runs at startup. Moves old uploads into the `assets` table and rewrites image URLs in albums to Asset IDs. Safe to run repeatedly.
  - A reference it cannot resolve becomes a `legacy-` ID and is retried on the next start. Its blob is never deleted.
- **Font Migration (`fontMigration.ts`)**:
  - Runs at startup and for every album that is read. Replaces system fonts with the bundled ones that have the same metrics, and lays out only text whose lines no longer fit.
- **Album Font (`albumFont.ts`)**:
  - The font new text boxes start with. The last pick is kept per album in localStorage on this device, never in the album. Captions of layouts keep their own font.
- **Album Archive (`albumArchive.ts`)**:
  - Exports an album as a zip (`manifest.json`, `album.json`, `assets/<id>/...`) and imports zips or older JSON-only files. Gets bytes that are not on this device from the server.
- **Asset Usage (`assetUsage.ts`)**:
  - Finds Asset IDs used by albums and stored assets that no album references. It deletes nothing.
- **Template Layout (`templateLayout.ts`)**:
  - Converts template definitions to normalized `PageElement.box` values for selected spread side.
  - Text that moves into or out of a designed layout gets another style and has to go through `fitLayoutTexts` (`textFit.ts`) before it is saved. That breaks its lines, and makes long titles smaller.
  - Turned elements of a design belong to the page with their centre (`isOnPageByCentre`). Always use `isElementOnSide`.
  - `layoutShuffle.ts` picks another layout and puts photos in frames of their shape. `layoutChoices.ts` lists the layouts for a page.
  - `layoutPageWithPhotos` is the one way to apply a layout, on the phone and the desktop. It crops photos to fill the template's frames, and keeps the page's text and shapes.
- **Text Editing Services**:
  - `textEditorExtensions.ts`: Tiptap extension setup.
  - `textEditorLayout.ts`: Overlay/editor sizing math.
  - `textLayoutMeasurementService.ts`: DOM measurement host for text layout.
  - `textSnapshot.ts`: Serialize editor DOM to runs/snapshots.
  - `textFit.ts`: Lays out a text element for a page size, in a box that grows with the text.

## Rules of Engagement
- **Do** keep services stateless where possible.
- **Do** handle errors gracefully and propagate them to the UI layer.
- **Do not** depend on UI components or React hooks within services (pure logic only).
- **Do** bump the archive format version when changing the zip layout incompatibly.
- **Do** keep file/IO boundaries in services and keep render math in `src/utils/*Renderer.ts`.
