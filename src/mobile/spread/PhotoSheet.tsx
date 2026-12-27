import React, { useMemo, useRef, useState } from 'react';
import { computeEffectivePrintPpi } from '../../hooks/canvasImage/quality';
import { useImageImport } from '../../hooks/useImageImport';
import { useImageUpload } from '../../hooks/useImageUpload';
import { APP_CONFIG } from '../../config';
import type { PageSide } from '../../services/templateLayout';
import { getAllSources } from '../../sources';
import { useAddToPool, useAlbumImagePool, useUsedImageKeys } from '../../states/albumStore';
import { useImageVersion } from '../../states/syncStore';
import type { AlbumSettings, ImagePageElement, PoolImage } from '../../types';
import { assetUrl } from '../../utils/assets';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import { sortSameOccasionFirst } from '../../utils/poolOrder';
import { GoogleImportStatus } from '../../components/GoogleImportStatus';
import { PhotoUploadStatus } from '../../components/PhotoUploadStatus';
import { BottomSheet } from '../components/BottomSheet';
import { getLayouts, MAX_PHOTOS_PER_PAGE } from './layoutChoices';
import { LayoutSuggestions } from './LayoutSuggestions';
import type { PageEditing } from './usePageEditing';

interface PhotoSheetProps {
    editing: PageEditing;
    settings: AlbumSettings;
    side: PageSide;
    pageNumber: number;
    /** The frame to put one photo in. Without it, several photos can be picked for the page. */
    targetFrame?: ImagePageElement;
    /** Photos from around this day come first. */
    nearDay?: string | null;
    onPlace: (image: PoolImage) => void;
    onClose: () => void;
}

const uploadSource = 'uploaded';

export const PhotoSheet: React.FC<PhotoSheetProps> = ({
    editing,
    settings,
    side,
    pageNumber,
    targetFrame,
    nearDay = null,
    onPlace,
    onClose,
}) => {
    const pool = useAlbumImagePool();
    const usedImageKeys = useUsedImageKeys();
    const addToPool = useAddToPool();
    const imageVersion = useImageVersion();
    const { uploadFiles, isUploading, errorMessage: uploadError } = useImageUpload(addToPool);
    const {
        importImages,
        isLoading: isImporting,
        errorMessage: importError,
        signedInSourceId,
    } = useImageImport(addToPool);
    const fileInputRef = useRef<HTMLInputElement>(null);
    /** In order. A video can be there several times, to show several of its moments. */
    const [pickedIds, setPickedIds] = useState<string[]>([]);
    const [showUnusedOnly, setShowUnusedOnly] = useState(false);
    const [isChoosingLayout, setIsChoosingLayout] = useState(false);

    const isUsed = (image: PoolImage) => usedImageKeys.has(`${image.sourceId}/${image.sourceImageId}`);
    const visible = showUnusedOnly ? pool.filter((image) => !isUsed(image)) : sortSameOccasionFirst(pool, usedImageKeys, nearDay);
    const picked = useMemo(() => {
        const byId = new Map(pool.map((image) => [image.id, image]));
        return pickedIds.flatMap((id) => byId.get(id) ?? []);
    }, [pickedIds, pool]);

    // The frame being filled, or a quarter page as a typical size when picking for a whole page.
    const spreadSize = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
    const box = targetFrame?.box ?? { x1: 0, y1: 0, x2: 0.25, y2: 0.5 };
    const isLowRes = (image: PoolImage) => {
        const ppi = computeEffectivePrintPpi({
            sourceWidth: image.width,
            sourceHeight: image.height,
            frameWidthPx: (box.x2 - box.x1) * spreadSize.maxWidth,
            frameHeightPx: (box.y2 - box.y1) * spreadSize.maxHeight,
            screenPpi: APP_CONFIG.SCREEN_PPI,
        });
        return ppi !== null && ppi < APP_CONFIG.PPI;
    };

    if (isChoosingLayout) {
        // With no layout for this many photos, offer the next bigger ones.
        let frameCount = picked.length;
        while (frameCount < MAX_PHOTOS_PER_PAGE && getLayouts(frameCount, settings).length === 0) frameCount++;
        return (
            <LayoutSuggestions
                layouts={getLayouts(frameCount, settings)}
                photos={picked}
                editing={editing}
                settings={settings}
                side={side}
                pageNumber={pageNumber}
                onBack={() => setIsChoosingLayout(false)}
                onClose={onClose}
            />
        );
    }

    const handleTap = (image: PoolImage) => {
        if (targetFrame) {
            onPlace(image);
            return;
        }
        setPickedIds((ids) => (ids.includes(image.id) ? ids.filter((id) => id !== image.id) : [...ids, image.id]));
    };

    const isBusy = isUploading || isImporting;
    const errorMessage = uploadError ?? importError;
    const { emptyFrameCount } = editing.page;
    const isOverLimit = picked.length > MAX_PHOTOS_PER_PAGE;

    const footer = !targetFrame && (
        <>
            {isOverLimit && <p className="m-hint">A page holds up to {MAX_PHOTOS_PER_PAGE} photos.</p>}
            {emptyFrameCount > 0 && (
                <button
                    type="button"
                    className="m-button secondary"
                    disabled={picked.length === 0}
                    onClick={() => {
                        editing.fillEmpty(picked);
                        onClose();
                    }}
                    data-testid="mobile-fill-empty"
                >
                    Fill {emptyFrameCount} empty
                </button>
            )}
            <button
                type="button"
                className="m-button"
                disabled={picked.length === 0 || isOverLimit}
                onClick={() => setIsChoosingLayout(true)}
                data-testid="mobile-make-page"
            >
                Make page{picked.length > 0 ? ` (${picked.length})` : ''}
            </button>
        </>
    );

    return (
        <BottomSheet
            title={targetFrame ? 'Choose a photo' : 'Photos'}
            subtitle={targetFrame ? (nearDay ? 'Those from around the same day come first' : 'Tap a photo to put it in the frame') : `Select photos for page ${pageNumber}`}
            onClose={onClose}
            closeLabel="Cancel"
            footer={footer}
            testId="mobile-photo-sheet"
        >
            <div className="m-chips">
                <button
                    type="button"
                    className="m-chip"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    data-testid="mobile-upload"
                >
                    ＋ Upload
                </button>
                {getAllSources().filter((source) => source.id !== uploadSource).map((source) => (
                    <button
                        key={source.id}
                        type="button"
                        className="m-chip"
                        disabled={isBusy}
                        onClick={() => void importImages(source.id)}
                        data-testid={`mobile-import-${source.id}`}
                    >
                        ＋ {source.name}
                    </button>
                ))}
                <button
                    type="button"
                    className={`m-chip${showUnusedOnly ? ' active' : ''}`}
                    aria-pressed={showUnusedOnly}
                    onClick={() => setShowUnusedOnly(!showUnusedOnly)}
                    data-testid="mobile-unused-only"
                >
                    Unused only
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={async (e) => {
                        const input = e.currentTarget;
                        await uploadFiles(Array.from(input.files ?? []));
                        input.value = '';
                    }}
                    data-testid="mobile-file-input"
                />
            </div>
            {signedInSourceId && (
                <div className="m-next-step" role="status">
                    <span>You're signed in to Google Photos.</span>
                    <button
                        type="button"
                        className="m-button"
                        onClick={() => void importImages(signedInSourceId)}
                        data-testid="mobile-choose-photos"
                    >
                        Choose photos
                    </button>
                </div>
            )}
            <PhotoUploadStatus />
            <GoogleImportStatus />
            {isBusy && <p className="m-hint" role="status">Adding photos…</p>}
            {errorMessage && <p className="m-error" role="alert">{errorMessage}</p>}
            {visible.length === 0 && !isBusy && (
                <p className="m-empty">
                    {pool.length === 0 ? 'No photos yet. Upload some to start.' : 'Every photo is already in the album.'}
                </p>
            )}
            {picked.some(({ video }) => video) && !targetFrame && (
                <p className="m-hint">Tap ＋1 to use a video more than once. Each picture can show another frame.</p>
            )}
            <div className="m-photo-grid">
                {visible.map((image) => {
                    const orders = pickedIds.flatMap((id, index) => (id === image.id ? [index + 1] : []));
                    const isPicked = orders.length > 0;
                    return (
                        <div key={image.id}>
                            <button
                                type="button"
                                className={isPicked ? 'picked' : ''}
                                aria-label={image.filename}
                                aria-pressed={targetFrame ? undefined : isPicked}
                                onClick={() => handleTap(image)}
                                data-testid="mobile-photo"
                            >
                                <img key={imageVersion} src={assetUrl(image.assetId, 'thumb')} alt="" loading="lazy" draggable={false} />
                                {isPicked && <span className="m-photo-order" data-testid="mobile-photo-order">{orders.join(', ')}</span>}
                                {image.video && <span className="m-photo-video" role="img" aria-label="Video" data-testid="mobile-photo-video">▶</span>}
                                {isUsed(image) && <span className="m-photo-used">✓ Used</span>}
                                {isLowRes(image) && <span className="m-photo-low-res">Low res</span>}
                            </button>
                            {isPicked && image.video && (
                                <button
                                    type="button"
                                    className="m-photo-again"
                                    onClick={() => setPickedIds((ids) => [...ids, image.id])}
                                    aria-label={`Use ${image.filename} once more`}
                                    data-testid="mobile-photo-again"
                                >
                                    ＋1
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </BottomSheet>
    );
};
