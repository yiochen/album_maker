import { useCallback, useState } from 'react';
import type { PoolImage } from '../types';
import { HeicConversionError, processAndSaveUpload } from '../services/imageUploadService';
import { usePageHeight, usePageWidth } from '../states/albumStore';

function describeFailures(failed: { name: string; error: unknown }[]): string | null {
    if (failed.length === 0) return null;
    const hasHeic = failed.some(({ error }) => error instanceof HeicConversionError);
    return `These photos could not be added:\n\n${failed.map(({ name }) => name).join('\n')}\n\n` +
        `They may be damaged or too large. Try adding fewer at a time${hasHeic ? ', or save the HEIC photos as JPEG first' : ''}.`;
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
