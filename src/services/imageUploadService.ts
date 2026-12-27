import { PoolImage } from '../types';
import { assetDB } from '../db';
import type { AssetRecord } from '../db';
import { computeAssetId } from '../utils/assets';
import { calculateThumbnailSize, PREVIEW_MAX_DIMENSION, PREVIEW_QUALITY, THUMBNAIL_MAX_DIMENSION, THUMBNAIL_QUALITY } from '../utils/assetSizes';
import { calculateCanvasMaxDimensions } from '../utils/imageUtils';
import { isServerConfigured } from './sync/supabaseClient';
import exifr from 'exifr';
import heic2any from 'heic2any';

/**
 * Custom error for unsupported HEIF formats (e.g., HDR or new iOS profiles).
 */
export class HeifUnsupportedError extends Error {
    constructor(filename: string) {
        super(`HEIF format not supported for: ${filename}`);
        this.name = 'HeifUnsupportedError';
    }
}

const loadImageDimensions = async (sourceFile: File): Promise<{ width: number; height: number }> => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(sourceFile);

    try {
        await new Promise((res, rej) => {
            img.onload = res;
            img.onerror = (e) => {
                console.error(`Failed to load image: ${sourceFile.name}`, {
                    type: sourceFile.type,
                    size: sourceFile.size,
                    error: e
                });
                rej(new Error(`Failed to load image: ${sourceFile.name}`));
            };
            img.src = objectUrl;
        });

        return { width: img.width, height: img.height };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
};

const drawResizedBlob = async (
    sourceFile: File,
    width: number,
    height: number,
    mimeType: string,
    quality: number
): Promise<Blob> => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(sourceFile);

    try {
        await new Promise((res, rej) => {
            img.onload = res;
            img.onerror = rej;
            img.src = objectUrl;
        });

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, width, height);

        return await new Promise<Blob>((res) => {
            canvas.toBlob((b) => res(b!), mimeType, quality);
        });
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
};

/** The bytes to keep in full size. `pickedFile` only matters to the server, so without one it is not kept. */
function originalBlobs(sourceFile: File, pickedFile: File): Pick<AssetRecord, 'original' | 'pickedFile'> {
    const original = new Blob([sourceFile], { type: sourceFile.type });
    if (sourceFile === pickedFile || !isServerConfigured) return { original };
    return { original, pickedFile: new Blob([pickedFile], { type: pickedFile.type || 'image/heic' }) };
}

async function createAsset(
    assetId: string,
    sourceFile: File,
    options: { pickedFile: File; sourceId?: string; sourceImageId: string; createdAt: number; thumbnailMaxWidth: number; thumbnailMaxHeight: number }
): Promise<AssetRecord> {
    const { width, height } = await loadImageDimensions(sourceFile);
    const previewSize = calculateThumbnailSize(width, height, PREVIEW_MAX_DIMENSION, PREVIEW_MAX_DIMENSION);
    const thumbSize = calculateThumbnailSize(width, height, options.thumbnailMaxWidth, options.thumbnailMaxHeight);

    const preview = await drawResizedBlob(sourceFile, previewSize.width, previewSize.height, sourceFile.type, PREVIEW_QUALITY);
    const thumb = await drawResizedBlob(sourceFile, thumbSize.width, thumbSize.height, sourceFile.type, THUMBNAIL_QUALITY);

    const record: AssetRecord = {
        id: assetId,
        ...originalBlobs(sourceFile, options.pickedFile),
        preview,
        thumb,
        filename: sourceFile.name,
        mimeType: sourceFile.type,
        width,
        height,
        sourceId: options.sourceId ?? 'uploaded',
        sourceImageId: options.sourceImageId,
        createdAt: options.createdAt,
    };
    await assetDB.addIfAbsent(record);
    return record;
}

/** Browsers other than Safari cannot decode HEIC/HEIF, so store a JPEG conversion instead. */
async function convertHeicIfNeeded(file: File): Promise<File> {
    let sourceFile: File = file;

    // Handle HEIC/HEIF conversion
    if (file.type === 'image/heic' || file.type === 'image/heif' || file.name.toLowerCase().endsWith('.heic')) {
        try {
            console.log(`Converting HEIC file: ${file.name}`);
            const result = await heic2any({
                blob: file,
                toType: 'image/jpeg',
                quality: 0.8,
                multiple: true // Try enabling multiple to handle containers better
            });

            // heic2any can return a single blob or an array of blobs
            const blob = Array.isArray(result) ? result[0] : result;
            sourceFile = new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", {
                type: 'image/jpeg',
                lastModified: file.lastModified
            });
        } catch (e) {
            console.error(`Failed to convert HEIC file: ${file.name}`, e);
            if (e instanceof Error && e.message.includes('ERR_LIBHEIF')) {
                throw new HeifUnsupportedError(file.name);
            }
            // For other errors, we'll continue and let it fail at the Image load stage
        }
    }

    return sourceFile;
}

/**
 * Processes a raw File object from an input, stores it as an asset, and returns
 * a PoolImage for the state. A file whose bytes are already stored reuses that asset.
 */
export async function processAndSaveUpload(
    file: File,
    pageWidth: number,
    pageHeight: number
): Promise<PoolImage> {
    // Hash the file as picked, not the HEIC conversion, so the same file always maps to the same asset.
    const assetId = await computeAssetId(file);

    let creationDate: number | undefined;
    let sourceImageId = file.name;

    try {
        const metadata = await exifr.parse(file);
        if (metadata && metadata.DateTimeOriginal) {
            const date = new Date(metadata.DateTimeOriginal);
            creationDate = date.getTime();
            sourceImageId = `${creationDate}/${file.name}`;
        }
    } catch (e) {
        console.warn('Failed to parse EXIF metadata:', e);
    }

    const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(pageWidth, pageHeight);
    const createdAt = creationDate || Date.now();
    const stored = await assetDB.get(assetId);
    // Another account may have dropped the original after uploading it to its own storage.
    if (stored && !stored.original) {
        await assetDB.restoreOriginal(assetId, originalBlobs(await convertHeicIfNeeded(file), file));
    }
    const asset = stored ?? await createAsset(assetId, await convertHeicIfNeeded(file), {
        pickedFile: file,
        sourceImageId,
        createdAt,
        thumbnailMaxWidth: maxWidth,
        thumbnailMaxHeight: maxHeight,
    });
    const thumbSize = calculateThumbnailSize(asset.width, asset.height, maxWidth, maxHeight);

    return {
        id: crypto.randomUUID(),
        sourceId: 'uploaded',
        sourceImageId,
        assetId,
        filename: file.name,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        thumbnailWidth: thumbSize.width,
        thumbnailHeight: thumbSize.height,
        createdAt,
    };
}

/** Stores a frame of a video as a photo, so that nothing else has to know about videos. */
export async function saveVideoFrame(frame: Blob, sourceImageId: string): Promise<{ assetId: string; width: number; height: number }> {
    const assetId = await computeAssetId(frame);
    const file = new File([frame], 'Video frame.jpg', { type: frame.type });
    const stored = await assetDB.get(assetId);
    if (stored && !stored.original) await assetDB.restoreOriginal(assetId, originalBlobs(file, file));
    const { width, height } = stored ?? await createAsset(assetId, file, {
        pickedFile: file,
        // Not `google-photos`, where the server looks for the still.
        sourceId: 'video-frame',
        sourceImageId,
        createdAt: Date.now(),
        thumbnailMaxWidth: THUMBNAIL_MAX_DIMENSION,
        thumbnailMaxHeight: THUMBNAIL_MAX_DIMENSION,
    });
    return { assetId, width: width!, height: height! };
}
