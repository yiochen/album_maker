import { useState, useCallback } from 'react';
import type { PoolImage } from '../types';
import type { SourceImage } from '../sources';
import { getSource, isPickerSource, SourceUserError } from '../sources';
import { updatePlacedPhotos } from '../services/photoUpdate';
import { useAlbumStore, usePageWidth, usePageHeight } from '../states/albumStore';
import { calculateThumbnailSize } from '../utils/assetSizes';
import { calculateCanvasMaxDimensions } from '../utils/imageUtils';

export const useImageImport = (onImport: (images: PoolImage[]) => void) => {
    const [isLoading, setIsLoading] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    /** A source that is signed in and waits for a tap to open its photo picker. */
    const [signedInSourceId, setSignedInSourceId] = useState<string | null>(null);
    const pageWidth = usePageWidth();
    const pageHeight = usePageHeight();

    const importImages = useCallback(async (activeSourceId: string) => {
        const activeSource = getSource(activeSourceId);
        if (!activeSource || !pageWidth || !pageHeight) return false;
        setErrorMessage(null);

        const needsSignIn = activeSource.requiresAuth && !activeSource.isAuthenticated();
        setSignedInSourceId(null);
        setIsLoading(true);
        try {
            // No `await` may come before these: they open a window, which has to follow the tap directly.
            if (needsSignIn) await activeSource.connect();
            else if (isPickerSource(activeSource)) await activeSource.openPicker();
        } catch (error) {
            console.error('Failed to connect to source:', error);
            setErrorMessage(error instanceof SourceUserError
                ? error.message
                : `Could not connect to ${activeSource.name}. Check your sign-in state and retry.`);
            setIsLoading(false);
            return false;
        }

        // Signing in used up this tap, so the picker has to wait for the next one.
        if (needsSignIn && isPickerSource(activeSource)) {
            setSignedInSourceId(activeSourceId);
            setIsLoading(false);
            return false;
        }

        const albumId = useAlbumStore.getState().album?.id;
        try {
            // Calculate canvas max dimensions based on album settings
            const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(
                pageWidth,
                pageHeight
            );

            const result = await activeSource.fetchImages({
                thumbnailMaxWidth: maxWidth,
                thumbnailMaxHeight: maxHeight,
                onProgress: (images) => onImport(images),
            });

            // Convert source images to pool images with optimal thumbnail sizes
            const poolImages: PoolImage[] = result.images.map((img: SourceImage) => {
                // Calculate optimal thumbnail size for this image
                const thumbSize = calculateThumbnailSize(
                    img.width,
                    img.height,
                    maxWidth,
                    maxHeight
                );

                return {
                    id: crypto.randomUUID(),
                    sourceId: activeSource.id,
                    sourceImageId: img.id,
                    assetId: img.assetId,
                    filename: img.filename,
                    mimeType: img.mimeType,
                    width: img.width,
                    height: img.height,
                    thumbnailWidth: thumbSize.width,
                    thumbnailHeight: thumbSize.height,
                    createdAt: img.createdAt,
                };
            });

            if (poolImages.length > 0) onImport(poolImages);
            if (albumId) await updatePlacedPhotos(albumId, activeSource.name, poolImages);
            return true;
        } catch (error) {
            console.error('Failed to import from source:', error);
            setErrorMessage(error instanceof SourceUserError
                ? error.message
                : `Import from ${activeSource.name} failed. Please retry in a moment.`);
            return false;
        } finally {
            setIsLoading(false);
        }
    }, [pageWidth, pageHeight, onImport]);

    const clearError = useCallback(() => setErrorMessage(null), []);

    return { importImages, isLoading, errorMessage, clearError, signedInSourceId };
};
