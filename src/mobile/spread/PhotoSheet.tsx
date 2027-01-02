import React, { useMemo, useRef, useState } from 'react';
import { computeEffectivePrintPpi } from '../../hooks/canvasImage/quality';
import { usePhotoTags } from '../../hooks/usePhotoTags';
import { useLongPress } from '../../hooks/useLongPress';
import { useImageImport } from '../../hooks/useImageImport';
import { useImageUpload } from '../../hooks/useImageUpload';
import { useSignInPrompt } from '../../hooks/useSignInPrompt';
import { APP_CONFIG } from '../../config';
import type { PageSide } from '../../services/templateLayout';
import { getAllSources } from '../../sources';
import { useAddToPool, useAlbumImagePool, useUsedImageKeys } from '../../states/albumStore';
import { useImageVersion } from '../../states/syncStore';
import type { AlbumSettings, ImagePageElement, PoolImage } from '../../types';
import { assetUrl } from '../../utils/assets';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import { photoKey } from '../../utils/importedPhotos';
import { sortSameOccasionFirst } from '../../utils/poolOrder';
import { scrollToMiddle } from '../../utils/scrollToMiddle';
import { GoogleImportStatus } from '../../components/GoogleImportStatus';
import { PhotoDetails } from '../../components/PhotoDetails';
import { TagBar } from '../../components/TagBar';
import { TagEditor } from '../../components/TagEditor';
import { PhotoUploadStatus } from '../../components/PhotoUploadStatus';
import { BottomSheet } from '../components/BottomSheet';
import { getCovers, getLayouts, MAX_PHOTOS_PER_PAGE } from '../../services/layoutChoices';
import { LayoutSuggestions } from './LayoutSuggestions';
import { PlacePhotoSheet } from './PlacePhotoSheet';
import type { PhotoPlace } from './usePageActions';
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
    /** Whether `onPlace` can put a photo in the place of the one that the sheet was opened to find. */
    canReplaceLocated?: boolean;
    onPlace: (image: PoolImage) => void;
    /** Goes to a page that the photo is on, or next to. */
    onOpenPage: (pageIndex: number, image: PoolImage) => void;
    onPlaceNear: (image: PoolImage, place: PhotoPlace, pageIndex: number) => void;
    onClose: () => void;
}

const uploadSource = 'uploaded';

interface PhotoButtonProps {
    image: PoolImage;
    /** Undefined if a tap does not pick photos. */
    isPicked: boolean | undefined;
    /** Whether the sheet was opened to find this photo. */
    isLocated: boolean;
    onTap: () => void;
    onLongPress: () => void;
    children: React.ReactNode;
}

const scrollToPhoto = (element: HTMLElement | null) => {
    if (element) scrollToMiddle(element);
};

const PhotoButton: React.FC<PhotoButtonProps> = ({ image, isPicked, isLocated, onTap, onLongPress, children }) => (
    <button
        type="button"
        ref={isLocated ? scrollToPhoto : undefined}
        className={`${isPicked ? 'picked' : ''}${isLocated ? ' located' : ''}`}
        aria-current={isLocated || undefined}
        aria-label={image.filename}
        aria-pressed={isPicked}
        {...useLongPress(onTap, onLongPress)}
        data-testid="mobile-photo"
    >
        {children}
    </button>
);

export const PhotoSheet: React.FC<PhotoSheetProps> = ({
    editing,
    settings,
    side,
    pageNumber,
    targetFrame,
    nearDay = null,
    canReplaceLocated = false,
    onPlace,
    onOpenPage,
    onPlaceNear,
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
    const { askFirst, prompt: signInPrompt } = useSignInPrompt();
    const fileInputRef = useRef<HTMLInputElement>(null);
    /** In order. A video can be there several times, to show several of its moments. */
    const [pickedIds, setPickedIds] = useState<string[]>([]);
    const photoTags = usePhotoTags();
    /** The photos whose tags are open. They stay the same if a tag hides them meanwhile. */
    const [taggedIds, setTaggedIds] = useState<string[] | null>(null);
    const [hasTagged, setHasTagged] = useState(false);
    const [detailsImage, setDetailsImage] = useState<PoolImage | null>(null);
    /** The photo to find a place for among the pages. */
    const [placingImage, setPlacingImage] = useState<PoolImage | null>(null);
    const [isChoosingLayout, setIsChoosingLayout] = useState(false);
    const [isChoosingSource, setIsChoosingSource] = useState(false);

    const isUsed = (image: PoolImage) => usedImageKeys.has(photoKey(image));
    const visible = sortSameOccasionFirst(photoTags.visible, nearDay);
    const picked = useMemo(() => {
        // Hidden photos must not get on a page. They are picked again once they are shown.
        const byId = new Map(photoTags.visible.map((image) => [image.id, image]));
        return pickedIds.flatMap((id) => byId.get(id) ?? []);
    }, [pickedIds, photoTags.visible]);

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
                layouts={[
                    // The first page is the front of the book.
                    ...(picked.length === 1 && pageNumber === 1 ? getCovers(settings) : []),
                    ...getLayouts(frameCount, settings),
                    ...(picked.length === 1 && pageNumber !== 1 ? getCovers(settings) : []),
                ]}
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

    if (taggedIds) {
        const closeTags = () => {
            setTaggedIds(null);
            // Ready for the next ones.
            if (hasTagged) setPickedIds([]);
            setHasTagged(false);
        };
        return (
            <BottomSheet title={taggedIds.length > 0 ? `Tag ${taggedIds.length} selected` : 'Edit tags'} onClose={closeTags} testId="mobile-tag-sheet">
                <TagEditor imageIds={taggedIds} onTagged={() => setHasTagged(true)} />
            </BottomSheet>
        );
    }

    if (isChoosingSource) {
        return (
            <BottomSheet title="Add photos" onClose={() => setIsChoosingSource(false)} closeLabel="Cancel" testId="mobile-source-sheet">
                <div className="m-action-list">
                    <button type="button" onClick={() => askFirst(() => fileInputRef.current?.click())} data-testid="mobile-upload">
                        Upload from this device
                    </button>
                    {getAllSources().filter((source) => source.id !== uploadSource).map((source) => (
                        <button
                            key={source.id}
                            type="button"
                            onClick={() => askFirst(() => {
                                // First, because it may open a window, which has to follow the tap directly.
                                void importImages(source.id);
                                setIsChoosingSource(false);
                            })}
                            data-testid={`mobile-import-${source.id}`}
                        >
                            {source.name}
                        </button>
                    ))}
                </div>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => {
                        void uploadFiles(Array.from(e.currentTarget.files ?? []));
                        setIsChoosingSource(false);
                    }}
                    data-testid="mobile-file-input"
                />
                {signInPrompt}
            </BottomSheet>
        );
    }

    const handleTap = (image: PoolImage) => {
        if (targetFrame) {
            onPlace(image);
            return;
        }
        setPickedIds((ids) => (ids.includes(image.id) ? ids.filter((id) => id !== image.id) : [...ids, image.id]));
    };

    /** Without repeated videos. */
    const pickedPhotoIds = [...new Set(picked.map(({ id }) => id))];
    const isBusy = isUploading || isImporting;
    const errorMessage = uploadError ?? importError;
    const { emptyFrameCount } = editing.page;
    const isOverLimit = picked.length > MAX_PHOTOS_PER_PAGE;

    const footer = !targetFrame && (
        <>
            {canReplaceLocated && (
                <button
                    type="button"
                    className="m-button secondary"
                    disabled={picked.length !== 1 || picked[0] === photoTags.located}
                    onClick={() => onPlace(picked[0])}
                    data-testid="mobile-replace-located"
                >
                    Replace marked
                </button>
            )}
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

    let subtitle = `Select photos for page ${pageNumber}. Hold one for details.`;
    if (targetFrame) subtitle = nearDay ? 'Those from around the same day come first' : 'Tap a photo to put it in the frame';
    else if (photoTags.located) subtitle = `The marked photo is the one on page ${pageNumber}`;

    const addButton = (
        <button
            type="button"
            className="m-chip"
            disabled={isBusy}
            onClick={() => setIsChoosingSource(true)}
            data-testid="mobile-choose-source"
        >
            ＋ Add photos
        </button>
    );

    return (
        <>
            <BottomSheet
                title={targetFrame ? 'Choose a photo' : 'Photos'}
                subtitle={subtitle}
                onClose={onClose}
                closeLabel="Cancel"
                footer={footer}
                testId="mobile-photo-sheet"
            >
                {pool.length > 0 && (
                    <TagBar
                        photoTags={photoTags}
                        selectedCount={pickedPhotoIds.length}
                        onEdit={targetFrame ? undefined : () => setTaggedIds(pickedPhotoIds)}
                        action={addButton}
                    />
                )}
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
                {pool.length === 0 && (
                    <div className="m-empty">
                        {!isBusy && <p>No photos yet.</p>}
                        {addButton}
                    </div>
                )}
                {pool.length > 0 && visible.length === 0 && <p className="m-empty">Your tags hide all photos.</p>}
                {picked.some(({ video }) => video) && !targetFrame && (
                    <p className="m-hint">Tap ＋1 to use a video more than once. Each picture can show another frame.</p>
                )}
                <div className="m-photo-grid">
                    {visible.map((image) => {
                        const orders = picked.flatMap(({ id }, index) => (id === image.id ? [index + 1] : []));
                        const isPicked = orders.length > 0;
                        return (
                            // Another order scrolls to the located photo again.
                            <div key={image === photoTags.located ? `${image.id} ${photoTags.order}` : image.id}>
                                <PhotoButton
                                    image={image}
                                    isPicked={targetFrame ? undefined : isPicked}
                                    isLocated={image === photoTags.located}
                                    onTap={() => handleTap(image)}
                                    onLongPress={() => setDetailsImage(image)}
                                >
                                    <img key={imageVersion} src={assetUrl(image.assetId, 'thumb')} alt="" loading="lazy" draggable={false} />
                                    {isPicked && <span className="m-photo-order" data-testid="mobile-photo-order">{orders.join(', ')}</span>}
                                    {image.video && <span className="m-photo-video" role="img" aria-label="Video" data-testid="mobile-photo-video">▶</span>}
                                    {isUsed(image) && <span className="m-photo-used">✓ Used</span>}
                                    {isLowRes(image) && <span className="m-photo-low-res">Low res</span>}
                                </PhotoButton>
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
            {/* On top, so that the photos keep their place. */}
            {detailsImage && (
                <BottomSheet
                    title="Photo details"
                    onClose={() => setDetailsImage(null)}
                    footer={(
                        <button
                            type="button"
                            className="m-button"
                            onClick={() => {
                                setPlacingImage(detailsImage);
                                setDetailsImage(null);
                            }}
                            data-testid="mobile-find-place"
                        >
                            Find a place in the album
                        </button>
                    )}
                    testId="mobile-photo-details"
                >
                    <PhotoDetails image={detailsImage} onOpenPage={(pageIndex) => onOpenPage(pageIndex, detailsImage)} />
                </BottomSheet>
            )}
            {placingImage && (
                <PlacePhotoSheet
                    image={placingImage}
                    settings={settings}
                    openPageIndex={pageNumber - 1}
                    onPlace={(place, pageIndex) => onPlaceNear(placingImage, place, pageIndex)}
                    onOpenPage={(pageIndex) => onOpenPage(pageIndex, placingImage)}
                    onClose={() => setPlacingImage(null)}
                />
            )}
        </>
    );
};
