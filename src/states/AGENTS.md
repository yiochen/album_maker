# State Management (`src/states`)

## Overview
We use **Zustand** for state management to avoid prop drilling and separate concerns. The state is divided into multiple stores:

1.  **`albumStore.ts`**: Manages the core data model (`Album`) and Undo/Redo logic.
    -   **Data Model**: Uses a **normalized box model** (`x1, y1, x2, y2` floats) for element positioning.
    -   **Command Pattern**: Mutations to the album MUST go through the `CommandManager`.
2.  **`uiStore.ts`**: Manages ephemeral UI state.
    -   `currentSpreadIndex`: Which spread is currently being viewed/edited.
    -   `selectedElementId` / `selectedPageId`: Selection state.
    -   `isImagePoolOpen`, `isSettingsOpen`: Panel visibility.
    -   `isSnappingEnabled`: Interaction preferences.
    -   `editingTextElementId`: Current text element in edit mode.
3.  **`editorInfraStore.ts`**: Runtime object references shared across hooks/components.
    -   `fabricCanvas`: Active Fabric canvas instance.
    -   `tiptapEditor`: Active Tiptap editor instance.
    -   Includes clear-if-match helpers to prevent stale references on unmount.
4.  **`syncStore.ts`**: What the interface shows about the account and sync. Only `services/sync` changes it.
5.  **`tagFilterStore.ts`**: Which tags are switched off in the photo lists, per album, in localStorage. `photoOrderStore.ts` has the order of these lists, for all albums. `locatedPhotoStore.ts` sets both aside while a list is open to find a page's photo ("Find"); `usePhotoTags` combines the three.

## Rules of Engagement
-   **Do** use individual selector hooks (e.g., `useAlbum()`, `useCurrentSpreadIndex()`) in components to minimize re-renders.
-   **Do not** destructure the entire store object (e.g., `const { ... } = useAlbumStore()`) in large components, as this causes re-renders on any state change.
-   **Command Pattern**: Mutations to the album MUST go through the `CommandManager` (wrapped by `albumStore` actions) to ensure Undo/Redo works.
-   **Runtime refs**: Never serialize/store Fabric/Tiptap runtime objects in `albumStore` or `uiStore`; use `editorInfraStore` only.

## Integration
-   **`AlbumEditor.tsx`**: Acts as the main orchestrator but now relies on stores instead of holding state itself.
-   **Hooks**: Custom hooks like `useAutoSave` and `useKeyboardShortcuts` can now subscribe to stores directly.
