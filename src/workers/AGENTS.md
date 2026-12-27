# Workers Directory (`src/workers`)

## Purpose
Contains Web Workers to handle heavy or I/O-bound tasks off the main thread, ensuring the UI remains responsive.

## Key Logic
- **`exportProcessor.ts`**: Handles parallel image rendering for export on the device. A PDF gets the same JPEG pages as a ZIP, put together by `src/utils/pdf.ts` here and on the server. The server uses the same drawing code (`src/utils/spreadRenderer.ts`). Uses a direct 2D context on an `OffscreenCanvas` to bypass DOM dependencies required by heavy canvas libraries like Fabric.js. Loads images through `assetUrl()`, which the service worker answers. The renderer waits for the fonts of a spread and fails the page if one can't be loaded, rather than print another font.
- **`googlePhotosImportWorker.ts`**: Only used when the server does not import (see `src/services/sync/googleImport.ts`). Downloads Google Photos originals, a few at a time and oldest first, computes each Asset ID, downloads the preview and thumbnail sizes, and saves the asset through `assetDB`. Message types live in `googlePhotosImportTypes.ts`.

## Rules of Engagement
- **Do** use workers for heavy computation or high-volume network requests.
- **Do** handle message passing asynchronously.
- **Do not** access the DOM or global `window` object within a worker.
- **Do** use `OffscreenCanvas` and direct 2D context for worker-side rendering to ensure environment compatibility.
- **Do not** import heavy main-thread-only dependencies (like full Fabric.js) into workers unless absolutely shimmed.
