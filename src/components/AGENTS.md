# Components Directory (`src/components`)

## Purpose
Contains all React UI components for the application, including the main Canvas, panels, and reusable UI elements like Modals. This is the desktop layout; the phone layout is in `src/mobile`.

## Key Components

### Core Layout
- **AlbumEditor (`AlbumEditor.tsx`)**: The main editor interface, managing the `useAlbum` hook and layout of the toolbar, canvas, and panels. Extracted from `App.tsx`.
- **LoadingScreen (`LoadingScreen.tsx`)**: A reusable full-screen or component-level loading indicator.

### Canvas
- **Canvas (`Canvas.tsx`)**:
  - The view layer for the Fabric.js canvas.
  - Delegates rendering logic to `useCanvasRender`.
  - Delegates interaction logic to `useCanvasInteraction`.
  - Uses `APP_CONFIG` for global configuration (PPI, sizes, etc.).
  - For text elements, Fabric is selection/display only; text editing and resizing are handled by the Tiptap overlay. Do not re-enable Fabric text transform handles as the primary UX.
  - The font picker lists `FONT_FAMILIES` from `utils/fonts.ts`. Bold and Italic are off when the font has no such style, and picking a font drops a style it lacks.
  - Uses `useCanvasViewportLayout` for zoomed viewport sizing/centering and scrolling behavior.
  - Registers drop target metadata via `DndDropContext` for accurate drag/drop hit testing.

### Navigation
- **PageNavigator (`PageNavigator.tsx`)**: The sidebar for navigating spreads.
- **SpreadThumbnail (`SpreadThumbnail.tsx`)**: Individual spread thumbnail component, handling lazy loading and intersection observation.

### Modals
- **Modals (`Modal.tsx`)**: Reusable dialog component handling overlays and keyboard (Escape) interactions.

### Account and Sync
- **AccountPanel (`AccountPanel.tsx`)**, **SyncStatus (`SyncStatus.tsx`)**, **SyncNotice (`SyncNotice.tsx`)**: Shared by both layouts. They show nothing, or are not shown, without a server.

### Shared Components (`src/components/common`)
- **NumberInput (`NumberInput.tsx`)**: A number input that only commits changes on blur or Enter, preventing formatting "jank" while typing.

### Drag and Drop (@dnd-kit)
- **DndWrapper (`DndWrapper.tsx`)**: The main context provider for @dnd-kit, managing drag state and `DragOverlay`.
- **DroppableCanvas (`DroppableCanvas.tsx`)**: Wrapper for the canvas element that makes it a valid drop target.
- **TagBar / TagEditor**: Filter photos by tag, and tag them. Shared with the phone layout.
- **DraggablePoolImage (`DraggablePoolImage.tsx`)**: Wrapper for image pool items that makes them draggable.

## Business Logic & Configuration

### Configuration
We use a global configuration file `src/config.ts` (`APP_CONFIG`) to avoid magic constants in components.
- **PPI**: 300 (Print), 96 (Screen)
- **UI Sizes**: Defined in `APP_CONFIG.BASE_UI_SIZES` and scaled via `getZoomCompensatedSizes`.
- **Other constants**: drag preview sizes, thumbnail sizes, and zoom-compensated badge/control defaults.

### Canvas Dimensions & Coordinates
- **Absolute Pixels**: The application uses absolute pixels at 300 PPI for positioning.
- **Spread Model**: The canvas represents a 2-page spread.
- **Zoom**: Handled via CSS transforms, managed by `useCanvasRender`.

## Rules of Engagement
- **Do** use `data-testid` attributes on interactive elements to support E2E testing (Playwright).
- **Do** explicitly close Modals in E2E tests.
- **Do** use `APP_CONFIG` instead of hardcoded numbers.
- **Do not** mix heavy business logic directly into view components; delegate to hooks or commands.
