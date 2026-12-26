import type { AssetSize } from '../utils/assets';
import type { AssetReplacement } from '../utils/importedPhotos';

/**
 * The stored bytes of an Asset. The original is absent once the server has it and this device keeps
 * small versions only. Any can be absent on records migrated from old uploads.
 */
export interface AssetBlobs {
    original?: Blob;
    preview?: Blob;
    thumb?: Blob;
}

export interface PendingImportInfo {
    ownerId: string;
    /** Session of the Google Photos picker. */
    sessionId: string;
    addedAt: number;
    /** Set once the original is there. The bytes are gone from this record then. */
    replacedBy?: AssetReplacement;
}

/** A stored Asset: original, preview and thumbnail bytes keyed by Asset ID. */
export interface AssetRecord extends AssetBlobs {
    id: string; // Asset ID (see utils/assets.ts)
    /**
     * The file as it was picked, if browsers can't show it and `original` is a JPEG version. Kept
     * until it is uploaded, because the Asset ID and the full quality belong to it.
     */
    pickedFile?: Blob;
    /** Accounts whose storage on the server has this asset in all sizes. */
    syncedTo?: string[];
    filename: string;
    mimeType: string;
    width?: number;
    height?: number;
    sourceId: string;
    sourceImageId: string;
    createdAt: number;
    /** Only for `pending-` IDs: the import that gets the original, and what took this record's place. */
    pending?: PendingImportInfo;
    /** `uploadedImages` keys this asset replaced, so old albums and JSON exports can be relinked. */
    legacyIds?: string[];
}

/** Pre-Asset record. The table is only read by the migration, which empties it. */
export interface LegacyUploadedImageRecord {
    id: string;
    sourceImageId: string;
    blob?: Blob;
    previewBlob?: Blob;
    thumbnailBlob?: Blob;
    filename: string;
    mimeType: string;
    width?: number;
    height?: number;
    createdAt: number;
}

export function legacyBlobs(record: LegacyUploadedImageRecord): AssetBlobs {
    return { original: record.blob, preview: record.previewBlob, thumb: record.thumbnailBlob };
}

/** Pick the bytes for a size, falling back to the closest variant that exists. */
export function pickAssetBlob(blobs: AssetBlobs, size: AssetSize): Blob | undefined {
    const { original, preview, thumb } = blobs;
    if (size === 'full') return original ?? preview ?? thumb;
    if (size === 'preview') return preview ?? thumb ?? original;
    return thumb ?? preview ?? original;
}
