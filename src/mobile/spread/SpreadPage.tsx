import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/icons/ArrowLeftIcon';
import { useElementActions } from '../../hooks/useElementActions';
import { isElementOnSide } from '../../services/templateLayout';
import { isImageElement, type PageElement } from '../../types';
import { useAlbumSettings, useAlbumSpreads } from '../../states/albumStore';
import { useSelectedPageSide, useSetCurrentSpreadIndex, useSetSelectedPageSide } from '../../states/uiStore';
import { HistoryButtons } from '../components/HistoryButtons';
import { WholeSpreadIcon } from '../components/icons';
import { showToast } from '../toastStore';
import { CropBar } from './CropBar';
import { canCrop } from './cropMath';
import { LayoutSheet } from './LayoutSheet';
import { PhotoSheet } from './PhotoSheet';
import { SpreadStrip } from './SpreadStrip';
import { SpreadToolbar } from './SpreadToolbar';
import { useCrop } from './useCrop';
import { usePageEditing } from './usePageEditing';
import type { PagePosition } from './viewLayout';

type OpenSheet = { kind: 'photos'; targetFrameId?: string } | { kind: 'layout' };

/** Router state for opening a spread with its photo sheet already up. */
export interface SpreadPageState {
    openPhotos?: boolean;
}

/** Edits one page at a time. The spread is in the URL, so Back returns to the storyboard. */
export const SpreadPage: React.FC = () => {
    const { spreadId } = useParams();
    const navigate = useNavigate();
    const spreads = useAlbumSpreads();
    const settings = useAlbumSettings();
    const side = useSelectedPageSide();
    const setSide = useSetSelectedPageSide();
    const setCurrentSpreadIndex = useSetCurrentSpreadIndex();
    const location = useLocation();
    const [isWholeSpread, setIsWholeSpread] = useState(false);
    const [sheet, setSheet] = useState<OpenSheet | null>(() => (
        (location.state as SpreadPageState | null)?.openPhotos ? { kind: 'photos' } : null
    ));
    const { handleImageDrop } = useElementActions();

    // The browser keeps this state across reloads, so it has to be used up.
    useEffect(() => {
        if (location.state) navigate(location.pathname, { replace: true, state: null });
    }, [location, navigate]);

    const spreadIndex = spreads.findIndex((spread) => spread.id === spreadId);

    useEffect(() => {
        if (spreadIndex >= 0) setCurrentSpreadIndex(spreadIndex);
    }, [spreadIndex, setCurrentSpreadIndex]);

    const handlePositionChange = useCallback((next: PagePosition) => {
        setSide(next.side);
        const nextId = spreads[next.spreadIndex]?.id;
        if (nextId && nextId !== spreadId) navigate(`/m/spread/${nextId}`, { replace: true });
    }, [navigate, setSide, spreadId, spreads]);

    const spread = spreads.at(spreadIndex);
    const editing = usePageEditing(spreadIndex === -1 ? undefined : spread, settings, side);
    const [cropElementId, setCropElementId] = useState<string | null>(null);
    const cropElement = spread?.elements.filter(isImageElement)
        .find((element) => element.id === cropElementId && canCrop(element.content));
    // Undo can take the photo away.
    if (cropElementId && !cropElement) setCropElementId(null);
    const crop = useCrop(spread?.id, cropElement, settings);
    const closeSheet = useCallback(() => setSheet(null), []);

    const handleElementTap = (element: PageElement) => {
        if (isImageElement(element) && element.content.isPlaceholder) {
            setSheet({ kind: 'photos', targetFrameId: element.id });
        }
    };

    const handleElementDoubleTap = (element: PageElement) => {
        if (!isImageElement(element) || element.content.isPlaceholder) return;
        if (!canCrop(element.content)) {
            showToast("This photo's size is unknown, so it can't be cropped");
            return;
        }
        // A photo across the fold needs the whole spread in view.
        setIsWholeSpread(!isElementOnSide(element, 'left') && !isElementOnSide(element, 'right'));
        setCropElementId(element.id);
    };
    const exitCrop = () => {
        crop?.commit();
        setCropElementId(null);
    };

    // Undo can remove the spread being shown, for example after duplicating it.
    if (spreadIndex === -1 || !spread || !settings) return <Navigate to="/m" replace />;

    const pageNumber = spreadIndex * 2 + (side === 'left' ? 1 : 2);
    let subtitle = `${side === 'left' ? 'Left' : 'Right'} page · p${pageNumber}`;
    if (crop) subtitle = 'Drag to move, pinch to zoom';
    else if (isWholeSpread) subtitle = `Pages ${spreadIndex * 2 + 1}–${spreadIndex * 2 + 2}`;
    const targetFrame = sheet?.kind === 'photos'
        ? spread.elements.filter(isImageElement).find((element) => element.id === sheet.targetFrameId)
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
                <HistoryButtons />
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
                spreads={spreads}
                settings={settings}
                position={{ spreadIndex, side }}
                isWholeSpread={isWholeSpread}
                onPositionChange={handlePositionChange}
                onElementTap={handleElementTap}
                onElementDoubleTap={handleElementDoubleTap}
                crop={crop}
                onCropExit={exitCrop}
                onAddPhotos={() => setSheet({ kind: 'photos' })}
                onElementsChange={editing.setElements}
            />
            {crop && <CropBar crop={crop} onDone={exitCrop} />}
            {!crop && sheet?.kind !== 'layout' && (
                <SpreadToolbar
                    onPhotos={() => setSheet({ kind: 'photos' })}
                    onLayout={() => setSheet({ kind: 'layout' })}
                />
            )}
            {sheet?.kind === 'photos' && (
                <PhotoSheet
                    editing={editing}
                    settings={settings}
                    side={side}
                    pageNumber={pageNumber}
                    targetFrame={targetFrame}
                    onPlace={(image) => {
                        // The position only matters for photos placed outside a frame.
                        if (targetFrame) {
                            handleImageDrop(spread.id, image, { x: 0, y: 0 }, targetFrame.id);
                            showToast('Photo placed. Double-tap it to crop');
                        }
                        closeSheet();
                    }}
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
