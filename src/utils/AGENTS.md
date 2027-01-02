# Utils Directory

This directory contains pure utility functions and stateless components used across the application.

## Core Services

### Image Utilities (`imageUtils.ts`)
Handles unit conversions and coordinate transforms.
- **`toModelPx`**: Converts browser pixels (96 DPI) to album pixels (300 DPI).
- **`toCanvasPx`**: Converts album pixels (300 DPI) to browser pixels (96 DPI).
- **Coordinate Wrappers**: Functions like `getCenterInPixels` ensure layout math is consistent across the editor and export worker.

### Orientation & Transform Logic (`orientationMatrix.ts`, `propertyUtils.ts`)
Manages non-destructive image manipulation (pan, zoom, flip, rotate) and property editing math.
- **Matrix-based math**: Uses linear algebra to maintain precision during complex multi-step transforms.
- **Atomic Operations**: 
    - `applyRotate90`: Left-multiplies `ROTATE_90_CW`. Resets zoom/pan.
    - `applyFlipH`/`applyFlipV`: Left-multiplies flip matrix. Keeps zoom, mirrors pan.
- **Property math**:
    - Unit conversions for inch/cm fields.
    - Box resize/reposition conversion between UI units and normalized box.
    - Zoom update logic that keeps pan bounds valid.

### Rendering Engine
The application uses two specialized renderers that share a common visual logic:
- **`rendererTypes.ts`**: Defines the shared `BaseRenderOptions`, `FabricRenderOptions`, and `OffscreenRenderOptions`.
- **Fabric Renderer (`fabricRenderer.ts`)**: Central utility for the **Main Thread (Editor)**. It handles incremental synchronization, layout, z-ordering, and zoom-compensated handles. Fabric is used for **static text rendering only** (`editable: false`); rich text editing is handled by a DOM-based Tiptap overlay (`components/canvas/TiptapTextEditor.tsx`).
- Also controls zoom-compensated image UI controls (pan control and low-res badge sizing).
- **Spread Renderer (`spreadRenderer.ts`)**: Draws a spread with the plain 2D Canvas API, for thumbnails, exports on the device and exports on the server. What differs between browsers and Node (fonts, decoding photos) is behind `RenderPlatform`: `offscreenCanvasRenderer.ts` for workers, `netlify/lib/spreadExport.ts` for Node. Never add a second copy of drawing code; `e2e/server-export-parity.spec.ts` compares both. Text elements are rendered using layout coordinates (`x`, `baselineY`) pre-computed by Fabric.js — no text wrapping or measurement is done here.

### Fonts (`fonts.ts`, `fontLoader.ts`)
`fonts.ts` is the only place that knows the fonts: labels, CSS values, styles, files, and the system fonts they replace. It has no browser dependencies, so Node can use it with the TTF files in `fonts/`. `fontLoader.ts` loads the WOFF2 files in the page, workers and the service worker.
- **Loading rule**: call `loadFonts(getTextFaces(content))` before measuring, drawing or exporting text. Browsers silently use another font until then.
- Set the canvas `font` with `getCanvasFont`. It never asks for a style the font lacks, which the browser would fake.
- Chinese fonts (`isLargeFont`) have megabytes. Never load them just to list them: show their labels with `getLabelFontFamily`.
- Characters that a font lacks come from the fallback fonts (`Album Emoji`, `Album Chinese`), never from the device. Albums store only the font that was picked: use `getFontStack` for CSS, and `getCanvasFont` for a canvas. `getTextFaces` includes the fallbacks a text needs.
- `findUnsupportedCharacters` finds what no font has. The editors warn about it, and the server refuses to export it.
- `fonts/README.md` says how to add or update a font.

### Photo Dates (`photoDate.ts`)
The album option `settings.showPhotoDates` prints the day a photo was taken in its corner. Both renderers call `drawPhotoDate`, which only uses physical sizes, so the date never scales with a photo or its crop.
- Elements keep the day as `content.takenOn`, set with `getTakenOn` when a photo is placed, because exports get no image pool and the server is in another time zone.
- `PoolImage.createdAt` of an upload can be the time of the upload. Google's times are always when the photo was taken, with or without milliseconds. Use `getTakenOn`, which leaves out dates that are not known.

### Text Style Utilities (`textStyleUtils.ts`)
Converts between our `TextRun[]` data model and Fabric.js's per-character style format.
- **`runsToFabricStyles`**: TextRun[] → Fabric format (for React→Fabric sync).
- **`fabricLinesToRuns`**: Fabric visual lines → TextRun[] with layout coordinates `x`/`baselineY` in pt (for Fabric→React sync + offscreen rendering). Splits runs at visual line boundaries.
- **`fabricStylesToRuns`**: Legacy flat conversion without layout coordinates.

## Rules of Engagement
- **Keep it Pure**: Utility functions should be stateless and deterministic.
- **Unit Awareness**: Always verify whether a function expects Model Pixels (PPI-indexed) or Canvas Pixels (Screen-indexed).
- **No Side Effects**: Do not access `localStorage` or `window` directly; pass necessary dependencies as arguments.
- **Editor/Export Parity**: If image/text render logic changes in one renderer, validate and update the other renderer accordingly.
