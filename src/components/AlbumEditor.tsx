import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PageElement } from '../types';
import {
  useAlbum,
  useSetName,
  useSetSettings,
  useAddToPool,
  useUpdateSpread,
  useUndo,
  useRedo,
  useCanUndo,
  useCanRedo,
  useUsedImageKeys
} from '../states/albumStore';
import { useNavigate } from 'react-router-dom';
import {
  useUIStore,
  useCurrentSpreadIndex,
  useSelectedElementId,
  useSelectedPageId,
  useSelectedPageSide,
  useSetSelectedPageId,
  useSetSelectedElementId,
  useSetSelectedPageSide,
  useActiveSidePanelTab,
  useIsSettingsOpen,
  useIsSnappingEnabled,
  useSetCurrentSpreadIndex,
  useToggleSidePanel,
  useSetSettingsOpen,
  useSetSnappingEnabled,
  useEditingTextElementId,
  useSelectedPoolImageIds,
  useSelectedPoolImageCount,
  useTogglePoolImageSelection,
  useClearPoolImageSelection,
  useSetSelectedPages,
  useSetActiveSidePanelTab,
} from '../states/uiStore';
import { isServerConfigured } from '../services/sync/supabaseClient';
import { useAlbumComments } from '../hooks/useAlbumComments';
import { useCommentStore, useHasComments, useOpenCommentCount } from '../states/commentStore';
import { useLocatedPhotoStore } from '../states/locatedPhotoStore';
import { useAutoSave } from '../hooks/useAutoSave';
import { useHoldAlbum } from '../hooks/useHoldAlbum';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useElementActions } from '../hooks/useElementActions';
import { useAlbumLifecycle } from '../hooks/useAlbumLifecycle';
import { AccountPanel } from './AccountPanel';
import { useShuffleLayout } from '../hooks/useShuffleLayout';
import { AlbumSettingsPanel } from './AlbumSettingsPanel';
import { PageNavigator } from './PageNavigator';
import { Canvas } from './Canvas';
import { CommentsDock } from './CommentsDock';
import { PropertiesPanel } from './PropertiesPanel';
import { ImagePool } from './ImagePool';
import { AlbumSelector } from './AlbumSelector';
import { DndWrapper } from './DndWrapper';
import { Modal } from './Modal';
import { LoadingScreen } from './LoadingScreen';
import { NavRail } from './NavRail';
import { ShareDialog } from './ShareDialog';
import { SidePanel } from './SidePanel';
import { SyncStatus } from './SyncStatus';
import { TopBar } from './TopBar';
import { LayoutPicker } from './LayoutPicker';
import { SelectedImageTemplatePanel } from './SelectedImageTemplatePanel';
import { ShapePanel } from './ShapePanel';
import { templates } from '../templates';
import {
  applyTemplateToSpreadSide,
  applyTemplateToSpreadSideWithImages,
  getPhotosOnSide,
  isElementOnSide,
  type LayoutPhoto,
  layoutPageWithPhotos,
} from '../services/templateLayout';
import { fitLayoutTexts } from '../services/textFit';
import { useAlbumStore } from '../states/albumStore';
import { isDesignedTemplate, type PoolImage, type TemplateDefinition } from '../types';

export const AlbumEditor: React.FC = () => {
  // Global State (Album)
  const album = useAlbum();
  const setName = useSetName();
  const setSettings = useSetSettings();
  const addToPool = useAddToPool();
  const navigate = useNavigate();
  const updateSpread = useUpdateSpread();
  const undo = useUndo();
  const redo = useRedo();
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const usedImageKeys = useUsedImageKeys();

  // UI State
  const currentSpreadIndex = useCurrentSpreadIndex();
  const selectedElementId = useSelectedElementId();
  const selectedPageId = useSelectedPageId();
  const selectedPageSide = useSelectedPageSide();
  const setSelectedPageId = useSetSelectedPageId();
  const setSelectedElementId = useSetSelectedElementId();
  const setSelectedPageSide = useSetSelectedPageSide();
  const activeSidePanelTab = useActiveSidePanelTab();
  const isSettingsOpen = useIsSettingsOpen();
  const isSnappingEnabled = useIsSnappingEnabled();
  const setCurrentSpreadIndex = useSetCurrentSpreadIndex();
  const toggleSidePanel = useToggleSidePanel();
  const setSettingsOpen = useSetSettingsOpen();
  const setSnappingEnabled = useSetSnappingEnabled();
  const editingTextElementId = useEditingTextElementId();
  const selectedPoolImageIds = useSelectedPoolImageIds();
  const selectedPoolImageCount = useSelectedPoolImageCount();
  const togglePoolImageSelection = useTogglePoolImageSelection();
  const clearPoolImageSelection = useClearPoolImageSelection();
  const setSelectedPoolImageIds = useUIStore((state) => state.setSelectedPoolImageIds);
  const setSelectedPages = useSetSelectedPages();
  const setActiveSidePanelTab = useSetActiveSidePanelTab();

  const [isShareOpen, setIsShareOpen] = useState(false);
  const closeShare = useCallback(() => setIsShareOpen(false), []);

  // Auto-save
  useAutoSave();

  useAlbumComments();
  const hasComments = useHasComments();
  const openCommentCount = useOpenCommentCount();
  /** Undefined: closed. Null: the list of all comments. */
  const [commentThread, setCommentThread] = useState<string | null | undefined>(undefined);

  // Text is only saved when its editor closes
  useHoldAlbum(editingTextElementId !== null);

  // Keyboard shortcuts
  useKeyboardShortcuts();

  useEffect(() => {
    if (activeSidePanelTab !== 'images') {
      clearPoolImageSelection();
      useCommentStore.getState().setOccasionDay(null);
      useLocatedPhotoStore.getState().clear();
    }
  }, [activeSidePanelTab, clearPoolImageSelection]);

  const getShuffled = useShuffleLayout();

  // Element actions (drop, update, delete)
  const { handleImageDrop, handleAddImage, handleAddText, handleAddShape, handleElementUpdate, handleElementDelete } = useElementActions();

  // Album lifecycle (CRUD, import/export)
  const {
    handleSelectAlbum,
    handleCreateAlbum,
    handleDeleteAlbum,
    handleImportAlbum,
    handleExportAlbum,
  } = useAlbumLifecycle();


  // Derived state
  const currentSpread = useMemo(() => {
    return album?.spreads[currentSpreadIndex];
  }, [album, currentSpreadIndex]);

  const effectiveSelectedElementId = selectedElementId || editingTextElementId;

  const selectedElement = useMemo(() => {
    if (!effectiveSelectedElementId || !currentSpread) return null;
    return currentSpread.elements.find((e: PageElement) => e.id === effectiveSelectedElementId) || null;
  }, [currentSpread, effectiveSelectedElementId]);

  const selectedPoolImages = useMemo(() => {
    if (!album) return [];
    const poolById = new Map(album.imagePool.map((image) => [image.id, image]));
    return selectedPoolImageIds
      .map((id) => poolById.get(id))
      .filter((image): image is NonNullable<typeof image> => !!image);
  }, [album, selectedPoolImageIds]);

  // Ensure currentSpreadIndex is valid
  if (album && currentSpreadIndex > Math.max(0, album.spreads.length - 1)) {
    setCurrentSpreadIndex(Math.max(0, album.spreads.length - 1));
  }

  if (!album || !currentSpread) {
    return <LoadingScreen message="No spreads in album" showSpinner={false} />;
  }

  const selectedPageNumber = currentSpreadIndex * 2 + (selectedPageSide === 'left' ? 1 : 2);
  const selectedPageLabel = selectedPageSide === 'left' ? 'Left Page' : 'Right Page';
  const pageAspectRatio = album.settings.pageWidth / album.settings.pageHeight;
  const selectedPageElementCount = currentSpread.elements.filter((element) => (
    isElementOnSide(element, selectedPageSide)
  )).length;

  /** Boxes replace what is on the page. A design keeps its text, and its photos if no others are given. */
  const applyLayout = async (template: TemplateDefinition, images?: PoolImage[]) => {
    const { id, elements } = currentSpread;
    if (!isDesignedTemplate(template)) {
      updateSpread(id, {
        elements: images
          ? applyTemplateToSpreadSideWithImages(elements, template, album.settings, selectedPageSide, images)
          : applyTemplateToSpreadSide(elements, template, album.settings, selectedPageSide),
      });
      return;
    }
    await applyPageLayout(template, images ?? getPhotosOnSide(elements, selectedPageSide));
  };

  /** Keeps the page's text. */
  const applyPageLayout = async (template: TemplateDefinition, photos: LayoutPhoto[]) => {
    const { id, elements } = currentSpread;
    const layout = layoutPageWithPhotos(elements, template, album.settings, selectedPageSide, photos);
    if (layout.restyledTextIds.length === 0) {
      updateSpread(id, { elements: layout.elements });
      return;
    }
    const fitted = await fitLayoutTexts(layout.elements, layout.restyledTextIds, album.settings);
    // The page may have changed while the text was measured.
    const current = useAlbumStore.getState().album?.spreads.find((spread) => spread.id === id);
    if (current === currentSpread) updateSpread(id, { elements: fitted });
  };

  const shuffleLayout = () => {
    const next = getShuffled(currentSpread, album.settings, selectedPageSide);
    if (!next) return;
    setSelectedElementId(null);
    void applyPageLayout(next.template, next.photos);
  };
  const hasFrames = currentSpread.elements.some((element) => element.type === 'image' && isElementOnSide(element, selectedPageSide));

  const renderSidePanelContent = () => {
    switch (activeSidePanelTab) {
      case 'navigator':
        return <PageNavigator />;
      case 'images':
        return (
          <ImagePool
            images={album.imagePool}
            usedImageKeys={usedImageKeys}
            selectedImageIds={selectedPoolImageIds}
            onImport={addToPool}
            onImageClick={togglePoolImageSelection}
            onSelectionChange={setSelectedPoolImageIds}
          />
        );
      case 'shapes':
        return (
          <ShapePanel
            onAddShape={(preset) => {
              handleAddShape(currentSpread.id, preset);
              setActiveSidePanelTab('properties');
            }}
          />
        );
      case 'properties':
        return (
          <PropertiesPanel
            spread={currentSpread}
            settings={album.settings}
            selectedElement={selectedElement}
            onElementUpdate={(updates, groupId) => {
              if (effectiveSelectedElementId && selectedPageId) {
                handleElementUpdate(selectedPageId, effectiveSelectedElementId, updates, groupId);
              }
            }}
            onElementDelete={() => {
              if (effectiveSelectedElementId && selectedPageId) {
                handleElementDelete(selectedPageId, effectiveSelectedElementId);
              }
            }}
          />
        );
      case 'templates':
        return (
          <LayoutPicker
            templates={templates}
            pageAspectRatio={pageAspectRatio}
            pageWidth={album.settings.pageWidth}
            pageHeight={album.settings.pageHeight}
            pageUnit={album.settings.unit}
            selectedPageElementCount={selectedPageElementCount}
            selectedPageLabel={selectedPageLabel}
            selectedPageNumber={selectedPageNumber}
            onShuffle={hasFrames ? shuffleLayout : undefined}
            onApply={(template) => {
              void applyLayout(template);
              setSelectedPageId(currentSpread.id);
              setSelectedElementId(null);
              setActiveSidePanelTab('properties');
            }}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="app-container" data-testid="album-editor">
      <TopBar
        albumSelector={
          <AlbumSelector
            currentAlbumId={album.id}
            albumName={album.name}
            onAlbumNameChange={setName}
            onSelectAlbum={handleSelectAlbum}
            onCreateAlbum={handleCreateAlbum}
            onDeleteAlbum={handleDeleteAlbum}
            onImportAlbum={handleImportAlbum}
            onExportAlbum={handleExportAlbum}
          />
        }
        syncStatus={<SyncStatus albumId={album.id} />}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onExport={() => navigate('/export')}
        onShare={isServerConfigured ? () => setIsShareOpen(true) : undefined}
        onComments={hasComments ? () => setCommentThread(commentThread === undefined ? null : undefined) : undefined}
        openCommentCount={openCommentCount}
        onSettingsClick={() => setSettingsOpen(!isSettingsOpen)}
        onAddImage={() => {
          if (currentSpread) handleAddImage(currentSpread.id);
        }}
        onAddText={() => {
          if (currentSpread) handleAddText(currentSpread.id);
        }}
        isSnappingEnabled={isSnappingEnabled}
        onSnappingToggle={() => setSnappingEnabled(!isSnappingEnabled)}
      />

      <DndWrapper className="main-content">
        <NavRail
          activePanel={activeSidePanelTab}
          onTogglePanel={toggleSidePanel}
          onExport={() => navigate('/export')}
        />

        <SidePanel activePanel={activeSidePanelTab}>
          {renderSidePanelContent()}
        </SidePanel>

        <aside
          className={`selected-template-side-panel${selectedPoolImageCount >= 1 ? ' open' : ' collapsed'}`}
          data-testid="image-pool-template-panel"
          aria-hidden={selectedPoolImageCount < 1}
        >
          {selectedPoolImageCount >= 1 && (
            <>
              <div className="side-panel-header">
                <span className="side-panel-title">Selected Layouts</span>
              </div>
              <div className="side-panel-content">
                <SelectedImageTemplatePanel
                  templates={templates}
                  selectedCount={selectedPoolImageCount}
                  pageAspectRatio={pageAspectRatio}
                  pageWidth={album.settings.pageWidth}
                  pageHeight={album.settings.pageHeight}
                  pageUnit={album.settings.unit}
                  selectedPageElementCount={selectedPageElementCount}
                  selectedPageLabel={selectedPageLabel}
                  selectedPageNumber={selectedPageNumber}
                onApply={(template) => {
                  void applyLayout(template, selectedPoolImages);
                  setSelectedPageId(currentSpread.id);
                  setSelectedElementId(null);
                  if (selectedPageSide === 'left') {
                    setSelectedPageSide('right');
                    setSelectedPages(new Set([currentSpreadIndex * 2 + 2]));
                  }
                  clearPoolImageSelection();
                }}
              />
              </div>
            </>
          )}
        </aside>

        <Canvas
          onImageDrop={handleImageDrop}
          onOpenComments={setCommentThread}
        />
      </DndWrapper>

      {isSettingsOpen && (
        <Modal
          title="Album Settings"
          onClose={() => setSettingsOpen(false)}
          titleTestId="settings-title"
        >
          <AlbumSettingsPanel
            settings={album.settings}
            onSettingsChange={setSettings}
            currentPageCount={album.spreads.length * 2}
          />
          {isServerConfigured && (
            <div className="settings-group">
              <h3 className="settings-label">Account</h3>
              <AccountPanel />
            </div>
          )}
        </Modal>
      )}
      {hasComments && commentThread !== undefined && (
        <CommentsDock threadKey={commentThread} onThreadKeyChange={setCommentThread} onClose={() => setCommentThread(undefined)} />
      )}
      {isShareOpen && <ShareDialog albumId={album.id} albumName={album.name} onClose={closeShare} />}
    </div>
  );
};
