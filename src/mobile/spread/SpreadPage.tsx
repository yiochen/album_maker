import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { CommentRequest, CommentThread } from '../../comments/comments';
import { ArrowLeftIcon } from '../../components/icons/ArrowLeftIcon';
import { useElementActions } from '../../hooks/useElementActions';
import { useHoldAlbum } from '../../hooks/useHoldAlbum';
import { isElementOnSide } from '../../services/templateLayout';
import { isImageElement, isTextElement, type PageElement, type PoolImage } from '../../types';
import { useAddElement, useAlbumId, useAlbumStore, useAlbumSettings, useAlbumSpreads, useUpdateSpread } from '../../states/albumStore';
import { useCurrentSpreadIndex, useSelectedPageSide, useSetCurrentSpreadIndex, useSetSelectedPageSide } from '../../states/uiStore';
import { useLocatedPhotoStore } from '../../states/locatedPhotoStore';
import { useCommentStore, usePlacedComments } from '../../states/commentStore';
import { extractPages } from '../../utils/albumPages';
import { photoKey } from '../../utils/importedPhotos';
import { findPhotoDay } from '../../utils/poolOrder';
import { SyncStatus } from '../../components/SyncStatus';
import { getNewTextFont } from '../../services/albumFont';
import { BackGuard } from '../BackGuard';
import { CommentsSheet } from '../components/CommentsSheet';
import { HistoryButtons } from '../components/HistoryButtons';
import { SwapSheet } from '../components/SwapSheet';
import { WholeSpreadIcon } from '../components/icons';
import { showToast } from '../toastStore';
import { ContextPill, type ElementAction } from './ContextPill';
import { CropBar } from './CropBar';
import { canCrop } from './cropMath';
import { applyPhotoStyle, createTextElement, duplicateElement, isPhoto, removePhoto } from './elementEdits';
import { FrameSheet } from './FrameSheet';
import { LayoutSheet } from './LayoutSheet';
import { PagesSheet } from './PagesSheet';
import { PageStyleSheet } from './PageStyleSheet';
import { PhotoSheet } from './PhotoSheet';
import { ShapeStyleSheet } from './ShapeStyleSheet';
import { SplitSheet } from './SplitSheet';
import { SpreadStrip } from './SpreadStrip';
import { SpreadToolbar } from './SpreadToolbar';
import { StyleSheet } from './StyleSheet';
import { TextSheet } from './TextSheet';
import { useCrop } from './useCrop';
import { usePageActions } from './usePageActions';
import { usePageEditing } from './usePageEditing';
import { useTextDraft } from './useTextDraft';
import type { PagePosition } from './viewLayout';

type OpenSheet = { kind: 'photos'; targetFrameId?: string; nearDay?: string | null; locatedId?: string } | { kind: 'layout' } | { kind: 'frame' } | { kind: 'style' } | { kind: 'pages' } | { kind: 'split' } | { kind: 'swap' } | { kind: 'comments'; threadKey: string | null };

/** Router state for opening a spread with its photo sheet already up. */
export interface SpreadPageState {
    openPhotos?: boolean;
    /** The comments on a photo or page to show. */
    commentThread?: string;
}

/** Edits one page at a time. The spread is in the URL, so Back returns to the storyboard. */
export const SpreadPage: React.FC = () => {
    const { spreadId } = useParams();
    const navigate = useNavigate();
    const spreads = useAlbumSpreads();
    const settings = useAlbumSettings();
    const albumId = useAlbumId();
    const side = useSelectedPageSide();
    const setSide = useSetSelectedPageSide();
    const currentSpreadIndex = useCurrentSpreadIndex();
    const setCurrentSpreadIndex = useSetCurrentSpreadIndex();
    const location = useLocation();
    const [isWholeSpread, setIsWholeSpread] = useState(false);
    const [sheet, setSheet] = useState<OpenSheet | null>(() => {
        const state = location.state as SpreadPageState | null;
        if (state?.commentThread) return { kind: 'comments', threadKey: state.commentThread };
        return state?.openPhotos ? { kind: 'photos' } : null;
    });
    const { threads } = usePlacedComments();
    const areMarkersShown = useCommentStore((state) => state.areMarkersShown);
    const { handleImageDrop } = useElementActions();
    const addElement = useAddElement();
    const updateSpread = useUpdateSpread();
    const [selectedId, setSelectedId] = useState<string | null>(null);

    // The browser keeps this state across reloads, so it has to be used up.
    useEffect(() => {
        if (location.state) navigate(location.pathname, { replace: true, state: null });
    }, [location, navigate]);

    const foundIndex = spreads.findIndex((spread) => spread.id === spreadId);
    const [hasShownSpread, setHasShownSpread] = useState(false);
    if (foundIndex >= 0 && !hasShownSpread) setHasShownSpread(true);
    // Undo, redo and moved pages can take away the spread in the URL. Then the one in its place is next.
    const spreadIndex = foundIndex === -1 && hasShownSpread ? Math.min(currentSpreadIndex, spreads.length - 1) : foundIndex;
    const replacementId = foundIndex === -1 ? spreads[spreadIndex]?.id : undefined;

    useEffect(() => {
        if (spreadIndex >= 0) setCurrentSpreadIndex(spreadIndex);
    }, [spreadIndex, setCurrentSpreadIndex]);

    useEffect(() => {
        if (replacementId) navigate(`/m/spread/${replacementId}`, { replace: true });
    }, [navigate, replacementId]);

    const handlePositionChange = useCallback((next: PagePosition) => {
        setSide(next.side);
        setSelectedId(null);
        const nextId = spreads[next.spreadIndex]?.id;
        if (nextId && nextId !== spreadId) navigate(`/m/spread/${nextId}`, { replace: true });
    }, [navigate, setSide, spreadId, spreads]);

    const goTo = (next: PagePosition) => {
        setSide(next.side);
        setSelectedId(null);
        setCurrentSpreadIndex(next.spreadIndex);
        // Not `spreads`: this comes right after a change to the album.
        const nextId = useAlbumStore.getState().album?.spreads[next.spreadIndex]?.id;
        if (nextId) navigate(`/m/spread/${nextId}`, { replace: true });
    };
    const pageActions = usePageActions({ spreadIndex, side }, goTo);

    const spread = spreads.at(spreadIndex);
    const editing = usePageEditing(spreadIndex === -1 ? undefined : spread, settings, side);
    const [cropElementId, setCropElementId] = useState<string | null>(null);
    const cropElement = spread?.elements.filter(isImageElement)
        .find((element) => element.id === cropElementId && canCrop(element.content));
    // Undo can take the photo away.
    if (cropElementId && !cropElement) setCropElementId(null);
    const crop = useCrop(spread?.id, cropElement, settings);
    const closeSheet = useCallback(() => setSheet(null), []);
    const isLocating = sheet?.kind === 'photos' && !!sheet.locatedId;
    useEffect(() => {
        if (!isLocating) useLocatedPhotoStore.getState().clear();
    }, [isLocating]);

    const removeEmptiedText = useCallback((fromSpreadId: string, elementId: string) => {
        const from = spreads.find(({ id }) => id === fromSpreadId);
        // Not `deleteElement`: undoing that puts the element on top of all others.
        if (from) updateSpread(fromSpreadId, { elements: from.elements.filter(({ id }) => id !== elementId) });
    }, [spreads, updateSpread]);
    const text = useTextDraft(settings, removeEmptiedText);
    const selected = spread?.elements.find(({ id }) => id === selectedId);
    const isStyling = sheet?.kind === 'style';

    // The page shows text as it is being typed.
    const { draft } = text;
    useHoldAlbum(!!draft || !!crop);
    const shownSpreads = useMemo(() => {
        if (!draft) return spreads;
        return spreads.map((candidate) => {
            if (candidate.id !== draft.spreadId) return candidate;
            const elements = candidate.elements.some(({ id }) => id === draft.element.id)
                ? candidate.elements.map((element) => (element.id === draft.element.id ? draft.element : element))
                : [...candidate.elements, draft.element];
            return { ...candidate, elements };
        });
    }, [draft, spreads]);

    const editText = (element: PageElement) => {
        if (!spread || !isTextElement(element)) return;
        setSheet(null);
        setSelectedId(element.id);
        text.open(spread.id, element);
    };

    const addText = () => {
        if (!spread) return;
        const element = createTextElement(side, getNewTextFont(albumId, spreads));
        setSelectedId(element.id);
        text.open(spread.id, element, true);
    };

    const startCrop = (element: PageElement) => {
        if (!isPhoto(element)) return;
        if (!canCrop(element.content)) {
            showToast("This photo's size is unknown, so it can't be cropped");
            return;
        }
        setSheet(null);
        setSelectedId(null);
        // A photo across the fold needs the whole spread in view.
        setIsWholeSpread(!isElementOnSide(element, 'left') && !isElementOnSide(element, 'right'));
        setCropElementId(element.id);
    };

    const handleElementTap = (element: PageElement) => {
        if (isImageElement(element) && element.content.isPlaceholder) {
            setSelectedId(null);
            setSheet({ kind: 'photos', targetFrameId: element.id });
            return;
        }
        const isBlankText = isTextElement(element) && element.content.runs.every((run) => !run.text.trim());
        if (isBlankText || (isTextElement(element) && element.id === selectedId)) editText(element);
        // A second tap deselects, because a photo can cover the whole page.
        else setSelectedId(element.id === selectedId && !isStyling ? null : element.id);
    };

    const handleElementDoubleTap = (element: PageElement) => {
        if (isTextElement(element)) editText(element);
        else startCrop(element);
    };

    const handleAction = (action: ElementAction) => {
        if (!spread || !selected) return;
        switch (action) {
            case 'crop':
                startCrop(selected);
                break;
            case 'frame':
                setSheet({ kind: 'frame' });
                break;
            case 'replace':
                setSheet({ kind: 'photos', targetFrameId: selected.id });
                break;
            case 'find': {
                if (!isPhoto(selected)) break;
                const key = photoKey(selected.content);
                if (!useAlbumStore.getState().album?.imagePool.some((image) => photoKey(image) === key)) {
                    showToast('This photo is not in your photo list any more');
                    break;
                }
                useLocatedPhotoStore.getState().locate(selected.content);
                setSheet({ kind: 'photos', locatedId: selected.id });
                break;
            }
            case 'style':
                setSheet({ kind: 'style' });
                break;
            case 'remove':
                editing.setElements(removePhoto(spread.elements, selected.id));
                setSelectedId(null);
                break;
            case 'edit':
                editText(selected);
                break;
            case 'duplicate': {
                const copy = duplicateElement(selected);
                addElement(spread.id, copy);
                setSelectedId(copy.id);
                break;
            }
            case 'delete':
                editing.setElements(spread.elements.filter(({ id }) => id !== selected.id));
                setSelectedId(null);
                break;
        }
    };

    /** Selects the photo there, so that it stands out. */
    const openPageOfPhoto = (pageIndex: number, image: PoolImage) => {
        closeSheet();
        goTo({ spreadIndex: Math.floor(pageIndex / 2), side: pageIndex % 2 === 0 ? 'left' : 'right' });
        const photo = extractPages(spreads)[pageIndex]?.elements.find((element) => isPhoto(element) && photoKey(element.content) === photoKey(image));
        setSelectedId(photo?.id ?? null);
    };

    const openComments = (thread: CommentThread | null) => {
        if (thread) {
            goTo({ spreadIndex: Math.floor(thread.pageIndex / 2), side: thread.pageIndex % 2 === 0 ? 'left' : 'right' });
        }
        setSheet({ kind: 'comments', threadKey: thread?.key ?? null });
    };

    const handleCommentRequest = (request: CommentRequest, { photo, pageIndex }: CommentThread) => {
        setSheet(null);
        switch (request) {
            case 'replace':
                if (photo) {
                    const pool = useAlbumStore.getState().album?.imagePool ?? [];
                    setSheet({ kind: 'photos', targetFrameId: photo.id, nearDay: findPhotoDay(photo.content, pool) });
                }
                break;
            case 'remove':
                if (photo && spread) editing.setElements(removePhoto(spread.elements, photo.id));
                break;
            case 'crop':
                if (photo) startCrop(photo);
                break;
            case 'delete-page':
                pageActions.deletePage(pageIndex);
                break;
            case 'bigger':
            case 'crowded':
            case 'layout':
                setSelectedId(null);
                setSheet({ kind: 'layout' });
                break;
            case 'move':
                navigate('/m');
                break;
        }
    };

    const applyStyleToPage = () => {
        if (!spread || !isPhoto(selected)) return;
        editing.setElements(applyPhotoStyle(spread.elements, side, selected));
        showToast('Applied to all photos on this page');
    };
    const exitCrop = () => {
        crop?.commit();
        setCropElementId(null);
    };

    if (spreadIndex === -1 || !spread || !settings) return <Navigate to="/m" replace />;

    const pageNumber = spreadIndex * 2 + (side === 'left' ? 1 : 2);
    let subtitle = `${side === 'left' ? 'Left' : 'Right'} page · p${pageNumber}`;
    if (crop) subtitle = 'Drag to move, pinch to zoom';
    else if (isWholeSpread) subtitle = `Pages ${spreadIndex * 2 + 1}–${spreadIndex * 2 + 2}`;
    const targetFrame = sheet?.kind === 'photos'
        ? spread.elements.filter(isImageElement).find((element) => element.id === sheet.targetFrameId)
        : undefined;
    const locatedFrame = sheet?.kind === 'photos'
        ? spread.elements.filter(isImageElement).find((element) => element.id === sheet.locatedId)
        : undefined;

    return (
        <div className="m-screen" data-testid="mobile-spread-view">
            <header className="m-header">
                <button
                    type="button"
                    className="m-icon-button"
                    onClick={() => navigate('/m')}
                    aria-label="Back to all spreads"
                    data-testid="mobile-back"
                >
                    <ArrowLeftIcon width="22" height="22" />
                </button>
                <div className="m-header-title">
                    <strong data-testid="mobile-spread-title">Spread {spreadIndex + 1} of {spreads.length}</strong>
                    <span data-testid="mobile-page-title">
                        {subtitle}
                    </span>
                </div>
                {!text.isOpen && !crop && <SyncStatus albumId={albumId} isCompact />}
                {!text.isOpen && <HistoryButtons />}
                {!crop && (
                    <button
                        type="button"
                        className={`m-icon-button${isWholeSpread ? ' active' : ''}`}
                        onClick={() => setIsWholeSpread(!isWholeSpread)}
                        aria-label="Show whole spread"
                        aria-pressed={isWholeSpread}
                        data-testid="mobile-whole-spread"
                    >
                        <WholeSpreadIcon />
                    </button>
                )}
            </header>
            <SpreadStrip
                spreads={shownSpreads}
                settings={settings}
                position={{ spreadIndex, side }}
                isWholeSpread={isWholeSpread}
                onPositionChange={handlePositionChange}
                onInsert={pageActions.insert}
                onElementTap={handleElementTap}
                onElementDoubleTap={handleElementDoubleTap}
                crop={crop}
                onCropExit={exitCrop}
                onAddPhotos={() => setSheet({ kind: 'photos' })}
                onElementsChange={editing.setElements}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onBackgroundTap={() => setSelectedId(null)}
                pill={selected && !sheet && !text.isOpen && !crop && (
                    <ContextPill element={selected} settings={settings} onAction={handleAction} />
                )}
                commentThreads={areMarkersShown && !text.isOpen ? threads : []}
                onCommentTap={(key) => openComments(threads.find((thread) => thread.key === key) ?? null)}
                onLockedTap={text.isOpen ? text.finish : undefined}
            />
            {!crop && !sheet && !text.isOpen && <BackGuard />}
            {crop && <CropBar crop={crop} onDone={exitCrop} />}
            {!crop && !text.isOpen && (!sheet || sheet.kind === 'photos') && (
                <SpreadToolbar
                    onPhotos={() => setSheet({ kind: 'photos' })}
                    onLayout={() => {
                        setSelectedId(null);
                        setSheet({ kind: 'layout' });
                    }}
                    onText={addText}
                    onStyle={() => setSheet({ kind: 'style' })}
                    onPages={() => {
                        setSelectedId(null);
                        setSheet({ kind: 'pages' });
                    }}
                    onComments={() => {
                        setSelectedId(null);
                        openComments(null);
                    }}
                />
            )}
            {sheet?.kind === 'photos' && (
                <PhotoSheet
                    editing={editing}
                    settings={settings}
                    side={side}
                    pageNumber={pageNumber}
                    targetFrame={targetFrame}
                    canReplaceLocated={!!locatedFrame}
                    nearDay={sheet.nearDay}
                    onPlace={(image) => {
                        // The position only matters for photos placed outside a frame.
                        const frame = targetFrame ?? locatedFrame;
                        if (frame) {
                            handleImageDrop(spread.id, image, { x: 0, y: 0 }, frame.id);
                            showToast('Photo placed. Double-tap it to crop');
                        }
                        closeSheet();
                    }}
                    onOpenPage={openPageOfPhoto}
                    onPlaceNear={(image, place, pageIndex) => {
                        closeSheet();
                        void pageActions.placePhoto(image, place, pageIndex);
                    }}
                    onClose={closeSheet}
                />
            )}
            {text.isOpen && text.draft && (
                <TextSheet
                    key={text.draft.element.id}
                    element={text.draft.element}
                    onChange={text.changeContent}
                    onWidthChange={text.changeWidth}
                    onClose={text.finish}
                />
            )}
            {sheet?.kind === 'frame' && isPhoto(selected) && selected.content.video && (
                <FrameSheet
                    key={selected.id}
                    element={selected}
                    video={selected.content.video}
                    onChosen={() => {
                        closeSheet();
                        showToast('Frame changed');
                    }}
                    onClose={closeSheet}
                />
            )}
            {isStyling && !crop && isPhoto(selected) && (
                <StyleSheet key={selected.id} spreadId={spread.id} element={selected} onApplyToPage={applyStyleToPage} onClose={closeSheet} />
            )}
            {isStyling && !crop && selected?.type === 'shape' && (
                <ShapeStyleSheet spreadId={spread.id} element={selected} onClose={closeSheet} />
            )}
            {isStyling && !crop && !isPhoto(selected) && selected?.type !== 'shape' && <PageStyleSheet spread={spread} onClose={closeSheet} />}
            {sheet?.kind === 'comments' && (
                <CommentsSheet
                    threadKey={sheet.threadKey}
                    onOpenThread={openComments}
                    onRequest={handleCommentRequest}
                    onClose={closeSheet}
                />
            )}
            {sheet?.kind === 'pages' && (
                <PagesSheet
                    spreads={spreads}
                    position={{ spreadIndex, side }}
                    onInsert={pageActions.insert}
                    onSplit={() => setSheet({ kind: 'split' })}
                    onSwap={() => setSheet({ kind: 'swap' })}
                    onDeletePage={pageActions.deletePage}
                    onDeleteSpread={pageActions.deleteOpenSpread}
                    onClose={closeSheet}
                />
            )}
            {sheet?.kind === 'split' && (
                <SplitSheet
                    pageIndex={pageNumber - 1}
                    settings={settings}
                    onSplit={(split) => void pageActions.splitPage(pageNumber - 1, split)}
                    onClose={closeSheet}
                />
            )}
            {sheet?.kind === 'swap' && (
                <SwapSheet
                    spreadIndex={spreadIndex}
                    pageIndex={pageNumber - 1}
                    onSwapPages={pageActions.swapPage}
                    onSwapSpreads={pageActions.swapSpread}
                    onClose={closeSheet}
                />
            )}
            {sheet?.kind === 'layout' && (
                <LayoutSheet
                    key={`${spread.id}-${side}`}
                    editing={editing}
                    settings={settings}
                    side={side}
                    pageNumber={pageNumber}
                    onClose={closeSheet}
                />
            )}
        </div>
    );
};
