import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PoolImage } from '../types';
import { getAllSources } from '../sources';
import { usePhotoTags } from '../hooks/usePhotoTags';
import { useCommentStore } from '../states/commentStore';
import { showPage } from '../states/uiStore';
import { sortSameOccasionFirst } from '../utils/poolOrder';
import { useImageImport } from '../hooks/useImageImport';
import { useImageUpload } from '../hooks/useImageUpload';
import { useSignInPrompt } from '../hooks/useSignInPrompt';
import { GoogleImportStatus } from './GoogleImportStatus';
import { PhotoUploadStatus } from './PhotoUploadStatus';
import { Modal } from './Modal';
import { PhotoDetails } from './PhotoDetails';
import { TagBar } from './TagBar';
import { TagEditor } from './TagEditor';
import { DraggablePoolImage } from './DraggablePoolImage';
import { UploadIcon } from './icons/UploadIcon';
import { AddImageIcon } from './icons/AddImageIcon';
import { CloseIcon } from './icons/CloseIcon';

/**
 * Props for the ImagePool component.
 */
interface ImagePoolProps {
    /** List of images currently in the pool. */
    images: PoolImage[];
    /** Set of source image keys currently placed on spreads. */
    usedImageKeys?: Set<string>;
    /** Selected image ids in click order. */
    selectedImageIds: string[];
    /** Callback fired when new images are imported. */
    onImport: (images: PoolImage[]) => void;
    /** Callback fired when an image is clicked. */
    onImageClick: (imageId: string, multi: boolean) => void;
    /** Callback fired with the ids that stay selected when others get hidden or were tagged. */
    onSelectionChange: (imageIds: string[]) => void;
    /** Callback fired when the pool close button is clicked. */
    onClose?: () => void;
}

/**
 * ImagePool component manages the library of images available for use in the album.
 * It allows importing images from various sources and dragging them onto the canvas.
 */
export const ImagePool: React.FC<ImagePoolProps> = ({
    images,
    usedImageKeys,
    selectedImageIds,
    onImport,
    onImageClick,
    onSelectionChange,
    onClose,
}) => {
    const [activeSourceId, setActiveSourceId] = useState<string>('google-photos');
    const fileInputRef = React.useRef<HTMLInputElement>(null);

    const sources = getAllSources();
    const {
        importImages,
        isLoading: isImporting,
        errorMessage: importErrorMessage,
        clearError,
        signedInSourceId,
    } = useImageImport(onImport);
    const {
        uploadFiles,
        isUploading,
        errorMessage: uploadErrorMessage,
        clearError: clearUploadError,
    } = useImageUpload(onImport);
    const { askFirst, prompt: signInPrompt } = useSignInPrompt();
    const errorMessage = uploadErrorMessage ?? importErrorMessage;
    const hasUploadError = !!uploadErrorMessage;
    const hasImportError = !!importErrorMessage;
    const photoTags = usePhotoTags();
    const occasionDay = useCommentStore((state) => state.occasionDay);
    const sortedImages = React.useMemo(() => (
        sortSameOccasionFirst(photoTags.visible, photoTags.located ? null : occasionDay)
    ), [occasionDay, photoTags.located, photoTags.visible]);
    const selectedImageIdSet = new Set(selectedImageIds);
    /** The images whose tags are open. They stay the same if a tag hides them meanwhile. */
    const [taggedIds, setTaggedIds] = useState<string[] | null>(null);
    const [hasTagged, setHasTagged] = useState(false);
    const [detailsImage, setDetailsImage] = useState<PoolImage | null>(null);

    // Layouts are applied to the selected images, so none of them may be hidden.
    useEffect(() => {
        const visibleIds = new Set(photoTags.visible.map(({ id }) => id));
        const kept = selectedImageIds.filter((id) => visibleIds.has(id));
        if (kept.length < selectedImageIds.length) onSelectionChange(kept);
    }, [onSelectionChange, photoTags.visible, selectedImageIds]);

    const closeTags = () => {
        setTaggedIds(null);
        // Ready for the next ones.
        if (hasTagged) onSelectionChange([]);
        setHasTagged(false);
    };

    const handleImportClick = () => askFirst(() => {
        clearUploadError();
        clearError();
        if (activeSourceId === 'uploaded') {
            fileInputRef.current?.click();
        } else {
            importImages(activeSourceId);
        }
    });

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        clearError();
        await uploadFiles(Array.from(e.target.files || []));
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const isLoading = isImporting || isUploading;

    return (
        <div className="image-pool" data-testid="image-pool">
            <div className="properties-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="properties-title" data-testid="image-pool-title">
                    Image Pool {images.length > 0 && `(${images.length} images)`}
                </h2>
                {onClose && (
                    <button
                        className="btn btn-ghost btn-icon"
                        onClick={onClose}
                        title="Close"
                        data-testid="close-pool-button"
                        style={{ width: 24, height: 24, padding: 4 }}
                    >
                        <CloseIcon width="16" height="16" />
                    </button>
                )}
            </div>

            <div className="image-pool-actions" data-testid="image-pool-actions">
                <select
                    className="source-selector"
                    value={activeSourceId}
                    onChange={(e) => setActiveSourceId(e.target.value)}
                    data-testid="source-selector"
                >
                    {sources.map(source => (
                        <option key={source.id} value={source.id}>
                            {source.name}
                        </option>
                    ))}
                </select>
                <button
                    className="btn btn-primary btn-sm"
                    onClick={handleImportClick}
                    disabled={isLoading}
                    data-testid="import-button"
                >
                    {isLoading ? (
                        <>
                            <span className="loading-spinner" style={{ width: 14, height: 14 }} />
                            {isUploading ? 'Uploading...' : 'Importing...'}
                        </>
                    ) : (
                        <>
                            <UploadIcon width="14" height="14" />
                            {activeSourceId === 'uploaded' ? 'Upload Files' : 'Import'}
                        </>
                    )}
                </button>
                <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    multiple
                    accept="image/*"
                    style={{ display: 'none' }}
                    data-testid="file-upload-input"
                />
            </div>

            {images.length > 0 && (
                <TagBar photoTags={photoTags} selectedCount={selectedImageIds.length} onEdit={() => setTaggedIds(selectedImageIds)} />
            )}
            {signInPrompt}
            {taggedIds && createPortal(
                <Modal title={taggedIds.length > 0 ? `Tag ${taggedIds.length} selected` : 'Edit tags'} onClose={closeTags}>
                    <TagEditor imageIds={taggedIds} onTagged={() => setHasTagged(true)} />
                </Modal>,
                document.body,
            )}

            {detailsImage && createPortal(
                <Modal title="Photo details" onClose={() => setDetailsImage(null)}>
                    <PhotoDetails
                        image={detailsImage}
                        onOpenPage={(pageIndex) => {
                            setDetailsImage(null);
                            showPage(pageIndex);
                        }}
                    />
                </Modal>,
                document.body,
            )}

            <div className="image-pool-content">
                <PhotoUploadStatus />
                <GoogleImportStatus />
                {signedInSourceId && (
                    <div className="image-pool-next-step" role="status">
                        <span>You're signed in to Google Photos.</span>
                        <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => importImages(signedInSourceId)}
                            data-testid="choose-photos-button"
                        >
                            Choose photos
                        </button>
                    </div>
                )}
                {errorMessage && (
                    <div className="inline-error-banner" role="alert" data-testid="image-pool-error">
                        <span className="inline-error-banner-text">{errorMessage}</span>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            {(hasImportError || hasUploadError) && (
                                <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => {
                                        if (hasImportError) {
                                            importImages(activeSourceId);
                                            return;
                                        }
                                        fileInputRef.current?.click();
                                    }}
                                >
                                    Retry
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => {
                                    clearUploadError();
                                    clearError();
                                }}
                            >
                                Dismiss
                            </button>
                        </div>
                    </div>
                )}
                {images.length === 0 ? (
                    <div className="pool-empty" data-testid="pool-empty">
                        <AddImageIcon />
                        <span>
                            Select a source and click "Import" to add images
                        </span>
                    </div>
                ) : (
                    <div className="image-masonry" data-testid="image-grid">
                        {sortedImages.map(image => (
                            <DraggablePoolImage
                                // Another order scrolls to the located image again.
                                key={image === photoTags.located ? `${image.id} ${photoTags.order}` : image.id}
                                image={image}
                                isLocated={image === photoTags.located}
                                isUsed={usedImageKeys?.has(`${image.sourceId}/${image.sourceImageId}`) ?? false}
                                isSelected={selectedImageIdSet.has(image.id)}
                                selectionOrder={selectedImageIds.indexOf(image.id) >= 0 ? selectedImageIds.indexOf(image.id) + 1 : undefined}
                                onClick={(event, clickedImage) => onImageClick(clickedImage.id, event.metaKey || event.ctrlKey)}
                                onShowDetails={setDetailsImage}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};
