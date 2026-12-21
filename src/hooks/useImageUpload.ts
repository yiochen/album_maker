import { useCallback, useState } from 'react';
import type { PoolImage } from '../types';
import { HeifUnsupportedError, processAndSaveUpload } from '../services/imageUploadService';
import { usePageHeight, usePageWidth } from '../states/albumStore';

function describeFailures(failed: { name: string; error: unknown }[]): string | null {
    const heifUnsupported = failed.filter(f => f.error instanceof HeifUnsupportedError);
    const others = failed.filter(f => !(f.error instanceof HeifUnsupportedError));

    if (others.length > 0) {
        const errorMessages = others.map(f => {
            const message = f.error instanceof Error ? f.error.message : 'Unknown error';
            return `${f.name}: ${message}`;
        });
        return `Failed to upload some files:\n\n${errorMessages.join('\n')}\n\n` +
            `This can happen with very large or corrupted files. Retry after reducing file size.`;
    }
    if (heifUnsupported.length > 0) {
        return `The following HEIC files are not supported by your browser (e.g. HDR or iOS 18 profiles):\n\n` +
            `${heifUnsupported.map(f => f.name).join('\n')}\n\n` +
            `Workarounds: Export as JPEG in Preview, use iPhone "Most Compatible", or convert then retry.`;
    }
    return null;
}

/** Stores picked files as assets and hands the resulting pool images to `onImport`. */
export const useImageUpload = (onImport: (images: PoolImage[]) => void) => {
    const [isUploading, setIsUploading] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const pageWidth = usePageWidth();
    const pageHeight = usePageHeight();

    const uploadFiles = useCallback(async (files: File[]) => {
        if (files.length === 0 || !pageWidth || !pageHeight) return;

        setErrorMessage(null);
        setIsUploading(true);
        const successful: PoolImage[] = [];
        const failed: { name: string; error: unknown }[] = [];

        try {
            for (const file of files) {
                try {
                    successful.push(await processAndSaveUpload(file, pageWidth, pageHeight));
                } catch (error) {
                    failed.push({ name: file.name, error });
                }
            }

            if (successful.length > 0) onImport(successful);
            setErrorMessage(describeFailures(failed));
        } catch (error) {
            console.error('Critical upload failure:', error);
            setErrorMessage('An unexpected upload error occurred. Please retry.');
        } finally {
            setIsUploading(false);
        }
    }, [onImport, pageHeight, pageWidth]);

    const clearError = useCallback(() => setErrorMessage(null), []);

    return { uploadFiles, isUploading, errorMessage, clearError };
};
