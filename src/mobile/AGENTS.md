# Mobile Directory (`src/mobile`)

## Purpose
The phone layout: its own screens and components on top of the same stores, commands, renderer, templates and export as the desktop editor. Target browser is Chrome on Android.

## Structure
- **`MobileApp.tsx`**: Frame shared by all phone screens. Mounts `useAutoSave`, so it must stay mounted while moving between them.
- **`storyboard/`** (`/m`): Grid of spreads, spread actions, album switching, page size (`PageSizeSheet`). Everything about the album as a whole is in `AlbumMenuSheet`, not on the page: sharing, export, size, page limit (`PageLimitSheet`), color theme (`ThemeSheet`), dates and the account. It offers no unit switch, because the canvas and export treat every page size as inches (`calculateCanvasMaxDimensions`).
- **`spread/`** (`/m/spread/:spreadId`): Page-by-page editing. `viewLayout.ts` holds all geometry of the spread strip. `PhotoSheet` places one photo or makes a page from several (where photos come from is behind its “Add photos” button, and holding a photo opens `src/components/PhotoDetails.tsx` over it; “Find” on a page's photo opens the sheet scrolled to it), `LayoutSheet` changes the page's layout, and `usePageEditing` has the page-wide edits behind both. `useCrop` with `CropOverlay` and `CropBar` is crop mode; `cropMath.ts` has its math. `gutters.ts` finds the lines between neighbouring photos from their boxes, since nothing about the layout is stored, and moves them. `useElementDrag` handles everything that can be dragged on a page: those lines, text, the selected photo (lined up with others by `snapping.ts`), and photos being swapped after holding them. A photo that fills its page is not moved, so that the page can still be swiped. `ContextPill` has the actions of the selected element, and `elementEdits.ts` the edits behind them. `useHoldToAdd` with `AddMarker` adds a spread or page when the finger rests during a swipe, at the line it goes towards (`findSeam`), and `PagesSheet` has the same as buttons, plus deleting the page or spread; both go through `usePageActions`. `SplitSheet` divides a page's photos over up to four pages by dragging, `SwapSheet` (in `components/`, also used by the storyboard) makes pages or spreads trade places, and `PlacePhotoSheet`, opened from a photo's details, shows where the photos taken before and after it are and puts it there. What they make is laid out by `src/services/pageArrangement.ts`. `useTextDraft` with `TextSheet` edits text, and `FontSheet` lists the fonts over it; `FrameSheet` chooses the frame of a video, `ShapeStyleSheet` colors a shape, and `StyleSheet` styles and resizes a photo (`SizeSlider` and `boxSize.ts`, shared with the width of text) and `PageStyleSheet` the background.
- **`gestures/`**: Pointer Events turned into taps, double taps, drags, pinches and long presses.
- **`components/`**: `BottomSheet`, `Toast`, `PagePreview` (a page as a card, drawn by `src/components/PageDrawing.tsx`) and other shared pieces.
- **`mobile.css`**: All styles. Class names start with `m-`. Check that state classes such as `active` have no bare rule in `src/index.css`, which is loaded too.

## Which layout is shown
`useIsMobileLayout` (`src/hooks/useLayoutMode.ts`) picks phones by coarse pointer plus a small width or height. `?layout=mobile`, `?layout=desktop` and `?layout=auto` override it for the browser tab.

## Rules of Engagement
- **Do not** make desktop components responsive, and do not import `mobile.css` classes outside this folder.
- **Do** keep the current spread in the URL and mirror it to `uiStore.currentSpreadIndex`, so Android's Back button works.
- **Do** make touch targets at least 44 CSS px, and inputs at least 16px so Chrome does not zoom the page.
- Fabric only draws here (`SpreadCanvas` uses a `StaticCanvas`). Touches go through `useCanvasGestures`, never through Fabric's own events.
- `useCanvasGestures` cancels `touchmove` on the stage. Without that, Chrome drops the click of a tap made right after a quick swipe.
- Two and three finger taps undo and redo (`useHistoryTaps`). A pinch only starts once the fingers have clearly moved, so that these taps change nothing else.
- The page can be zoomed (`useViewZoom`). Sizes that must stay the same on screen inside the strip are multiplied by the CSS variable `--m-unscale`.
- Anything that opens over the page uses `useCloseOnBack`, so Android's Back closes it instead of leaving the spread.
- A page cannot switch off Android's edge swipe, which is the system's Back. `BackGuard` makes the first one on the spread view only show a hint, since page swipes often start near the edge.
- During a drag or pinch, change a local draft and save it once in `onGestureEnd`. That makes the gesture one undo step. Text editing works the same way: `useTextDraft` saves once when the sheet closes, or when the app goes to the background.
- Do not let anything change the stage's height while fingers are on it. The page would move under them.
- `ElementTargets` puts an invisible box over every drawn element. Use `target.closest('[data-element-id]')` for hit testing.
- A layout change keeps photos in order and keeps written text (`layoutPageWithPhotos`). Say so in a toast with Undo when photos are dropped.
- Text has a fixed size in points, so it needs `fitText` (`services/textFit.ts`) whenever its box or the page changes size.
- Text in a designed layout gets smaller while typing, until a size is picked by hand (`maxFontSize` in `useTextDraft`).
- Text lines are broken by `textLayoutMeasurementService`, the same layout as on desktop. Never store text runs that it has not measured.
- The app shrinks to `visualViewport` while the keyboard is open (`useVisibleArea`). It then has the class `keyboard-open`, which makes the text sheet compact, so that all its tools stay visible. Styling buttons in the text sheet take the focus on purpose, so the keyboard closes and stays closed. Do not chain `.focus()` in their commands.
- Delete elements by saving the remaining ones with `setElements`. Undoing `deleteElement` puts the element on top of all others.
- A sheet can open under a finger that is still down. `BottomSheet` ignores the click from that press.
- Undo, redo, and adding or deleting a page can replace the open spread by one with another ID. `SpreadPage` then shows the spread in its place and corrects the URL.
- New top-level routes need a rewrite in `netlify.toml`. Anything under `/m/` is already covered.

## Tests
`e2e/mobile/` runs in the `mobile` Playwright project (Pixel 7). `fixtures.ts` has helpers for real touch input through CDP. Sheets slide and pages move, so call `waitUntilStill` before measuring a position, and `tapElement` for taps on elements. Use `reloadAfterSave` instead of `page.reload()` after an edit.

Restart `npm run dev` before a full run if you edited files while it was up. Some desktop specs import store modules by URL, and after a hot update they get a second, empty copy.
