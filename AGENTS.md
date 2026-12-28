# Photo Album Editor - High Level Blueprint

## Project Overview

A web-based photo album editor built with React + TypeScript. It provides a Google Slides-like interface for creating spread layouts with drag-and-drop images, text overlays, templates, and export.

## Tech Stack

- **Framework**: React 19 + TypeScript
- **Build Tool**: Vite
- **State Management**: Zustand
- **Database**: IndexedDB via Dexie.js
- **Server** (optional): Supabase (Google sign-in, Postgres), Cloudflare R2 (photos) and Netlify Functions
- **Canvas**: Fabric.js v7 (editor view), native OffscreenCanvas 2D (worker export)
- **Styling**: Vanilla CSS with design tokens
- **Testing**: Playwright (E2E + visual snapshots)

## Architecture

The app is organized into modular layers. Always consult the nearest `AGENTS.md` before modifying a module.

### Core Modules
- **[Commands](src/commands/AGENTS.md)**: Undo/Redo command pattern and merge/group behavior.
- **[Components](src/components/AGENTS.md)**: View layer, canvas shell, editor layout.
- **[Mobile](src/mobile/AGENTS.md)**: Phone layout with its own screens and routes, sharing stores, commands and renderer.
- **[Hooks](src/hooks/AGENTS.md)**: Canvas lifecycle, interactions, persistence, text editing orchestration.
- **[States](src/states/AGENTS.md)**: Global stores (`albumStore`, `uiStore`, `editorInfraStore`).
- **[Utils](src/utils/AGENTS.md)**: Pure render/math/conversion utilities used by editor and workers.
- **[Services](src/services/AGENTS.md)**: Stateless business logic (upload processing, asset migration, album archive, text editor helpers, template layout, storage).
- **[Workers](src/workers/AGENTS.md)**: Export processor and Google Photos import running off main thread.
- **[Sources](src/sources/AGENTS.md)**: Provider plugin layer (dummy, uploaded, Google Photos).
- **[Database](src/db/AGENTS.md)**: IndexedDB schema and persistence helpers.
- **[Sync](src/services/sync/AGENTS.md)**: Sign-in and local-first sync of albums and photos.
- **Shared albums (`src/share/`)**: The page behind a share link, for people without an account.
- **Comments (`src/comments/`)**: What people leave on a shared album. `placeComments` finds the photo (element ID) or page (`getPageId`) they belong to now, so keep those IDs when changing or moving things. `commentStore` has those of the open album.
- **[Server](supabase/AGENTS.md)**: Database schema, access rules and Netlify Functions.
- **Service Worker (`src/sw.ts`)**: Asset and spread thumbnail routes + Google Photos caching.

## Core Concepts

### Spread Model
The fundamental design unit is a **Spread** (two pages side by side). Elements are stored at spread scope.

Pages have permanent IDs too, which they keep when spreads are paired anew. Read them with `getPageId` (`src/utils/albumPages.ts`).

### Shared Albums
- `/share#<code>` shows an album read-only. `main.tsx` starts it instead of the app: it must not create an album, register the service worker or store anything. Only signing in to comment stores a session. Google returns to `/share/`, with a slash, so that `finishSignIn` can open `/share#<code>` as another address.
- The code is in the fragment, which browsers never send, so it stays out of logs and link previews. `netlify.toml` keeps the page out of search engines.

### Desktop and Mobile Layouts
- `useIsMobileLayout` shows `src/mobile` on phones and `AlbumEditor` everywhere else.
- Both edit the same album. Keep business logic in stores, services and utils so neither layout owns it.

### Text Editing Model (Product Rules)
- Enter text edit on **double-click**.
- Newly created text enters edit mode immediately.
- Fabric text is display/selection only; rich editing is handled by Tiptap DOM overlay.
- Overlay size on close is source of truth for final text box dimensions.
- Text formatting actions live in the floating text toolbar while editing.

### Gapless Normalized Layout
- Elements store normalized `box` edges (`x1,y1,x2,y2` in `[0,1]`).
- Rendering uses `calculateGaplessRect()` to snap box edges to shared integer pixel boundaries.
- Layout math targets **300 PPI model space**.
- Editor canvas renders in **96 PPI screen space** and uses conversion utilities.

### Layouts
- `src/templates` has two kinds. A `BoxTemplate` splits the page into boxes. A `DesignedTemplate` (`designedTemplates.ts`) returns layers for the page's size: photos, shapes and styled text on top of each other. Covers are designs with a title and a subtitle.
- Every layout with a caption below its photos has a twin without one (`pair`), with the same space above and below. Don't add layouts that look like others, mirrored ones (the pickers can mirror a page), or shapes that only suit some pages without a `validAspectRatio`. `e2e/mobile/layout-set.spec.ts` checks this.
- Applying a layout copies it into ordinary elements. Those of a design have a `layoutSlot`, so that the next layout can take away its decoration and restyle its text and photos.
- Colors in designs have a role (`ThemeColor`). `AlbumSettings.colorTheme` gives each role a color (`src/utils/colorThemes.ts`), and elements keep the role in `themeColor`, so that changing the theme can recolor them. Elements whose color was changed by hand are left alone. Text roles only go on the background roles named at `ThemeRole`.
- `ImagePageElement.frameShape` rounds a photo's frame. Both renderers and the DOM previews get the outline from `src/utils/frameShape.ts`.

### Assets
- Albums reference images by **Asset ID** (`ImageContent.assetId`, `PoolImage.assetId`), never by URL. See `CONTEXT.md` for the term.
- Stored IDs are `sha256-<hash of the original bytes>`, so they are the same on every device.
- A video from Google Photos is an ordinary photo to everything that shows or exports pages: a still, or the frame that was chosen for that one picture. `ImageContent.video` and `PoolImage.video` only say which video it comes from.
- `src/utils/photoTags.ts` has the tags that the image pool is filtered by. Used, Photo and Video follow from the album and are never stored. The user's own are `Album.tags` and `PoolImage.tagIds`. Which ones are switched off belongs to the device (`src/states/tagFilterStore.ts`).
- Adding photos without an account first explains what that means and offers to sign in (`src/hooks/useSignInPrompt.tsx`), until the user chooses to go on without. Use its `askFirst` for every new way to add photos.
- `Album.imagePool` has the latest import first. Photo lists show it by the day photos were taken (`sortByDateTaken` in `src/utils/poolOrder.ts`) unless the user chose the order of the pool (`src/states/photoOrderStore.ts`).
- `src/utils/assets.ts` owns the ID formats, and `assetUrl(id, size)` is the only way to turn an ID into a URL.

### Server and Sync
- The app is local-first: the editor only waits for IndexedDB, and albums sync in the background.
- Everything must keep working signed out, and when the server variables are missing. `isServerConfigured` hides all account UI then.
- The owner sets up the real projects by hand with `docs/server-setup.md`. Never handle their secrets, and never point tests at them.

### Fonts
- All text uses the fonts bundled with the app, so it has the same line breaks on every device and in exports. Nothing is loaded from Google.
- `src/utils/fonts.ts` is the registry. Load a font before measuring or drawing text with it.

### Image Quality Guardrail
- Image content includes optional `originalWidth`/`originalHeight`.
- `CanvasImageElement` computes effective print PPI and shows a **Low Res** pill when below 300 PPI.
- Badge sizing and spacing are zoom-compensated and adaptive for small on-screen frames.

## Directory Snapshot

```text
src/
├── commands/
├── components/
├── db/
├── hooks/
├── mobile/
├── services/
├── share/
├── sources/
├── states/
├── templates/
├── types/
├── utils/
├── workers/
├── sw.ts
└── registerSW.ts
```

## Service Worker (`src/sw.ts`)

Compiled separately by the Vite plugin. Handles:
- `/__local__/assets/<assetId>/<thumb|preview|full>`: image bytes from IndexedDB, then from the server (`src/remoteAssets.ts`), or generated for dummy colors. 503 means that the photo exists but can't be loaded right now; it is never cached.
- `/__local__/spreadThumbnails/...`: rendered spread thumbnails.
- Requests to other servers and to `/.netlify/` are left to the browser, except the next ones.
- Cache-first behavior for `lh3.googleusercontent.com` URLs and for `/fonts/`.

Registered via `src/registerSW.ts` with `skipWaiting()` + `clients.claim()`. Startup calls `waitForAssetRoute()` because an older worker can still control the page right after a deploy.

## Global Rules of Engagement

1. **Read Before You Write**: Check local `AGENTS.md` first.
2. **State Mutation Discipline**: Persistent album edits must go through command-backed store actions.
3. **Unit Discipline**: Be explicit whether code is in normalized, model px (300), or canvas px (96).
4. **Render Parity**: Editor and worker export should produce matching visual results.
5. **Fabric v7 Uniform Scaling**: Keep `canvas.uniformScaling` synchronized with active image lock setting.
6. **Testing Discipline**: Prefer `data-testid`, deterministic waits, and no external auth dependencies unless under test.

## Development

```bash
npm install
npm run dev
npm run lint
npm run test:e2e                              # desktop and mobile, without a server
npm run test:server                           # sign-in and sync, needs Docker and the Supabase CLI
npx playwright test --project=mobile          # phone layout only, needs `npm run dev`
```
