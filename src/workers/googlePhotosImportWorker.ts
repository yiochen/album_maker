import { calculateThumbnailSize, PREVIEW_MAX_DIMENSION } from '../utils/assetSizes';
import { computeAssetId } from '../utils/assets';
import { assetDB } from '../db';
import type {
    GooglePhotosImportWorkerRequest,
    GooglePhotosImportWorkerResponse,
    GooglePhotosImportedAsset,
    GooglePhotosImportItem,
} from './googlePhotosImportTypes';

const fetchBlob = async (
    url: string,
    accessToken: string,
    expectedMimeType: string,
): Promise<Blob> => {
    const response = await fetch(url, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch Google Photos asset: ${response.status}`);
    }

    const blob = await response.blob();
    if (blob.type) {
        return blob;
    }

    return new Blob([blob], { type: expectedMimeType });
};

/** Google makes stills as large as they are asked for, but not larger than the video. */
const MAX_STILL_DIMENSION = 4096;

const importItem = async (
    item: GooglePhotosImportItem,
    request: GooglePhotosImportWorkerRequest,
): Promise<GooglePhotosImportedAsset> => {
    const previewSize = calculateThumbnailSize(
        item.width,
        item.height,
        PREVIEW_MAX_DIMENSION,
        PREVIEW_MAX_DIMENSION,
    );
    const thumbnailSize = calculateThumbnailSize(
        item.width,
        item.height,
        request.thumbnailMaxWidth,
        request.thumbnailMaxHeight,
    );

    // The Asset ID comes from the original's bytes, so the original has to be fetched first.
    // `no` leaves out the play button of a video.
    const suffix = item.isVideo ? '-no' : '';
    const originalSize = item.isVideo ? `w${item.width ?? MAX_STILL_DIMENSION}-h${item.height ?? MAX_STILL_DIMENSION}${suffix}` : 'd';
    const original = await fetchBlob(`${item.baseUrl}=${originalSize}`, request.accessToken, item.mimeType);
    const assetId = await computeAssetId(original);
    const mimeType = item.isVideo ? original.type : item.mimeType;

    if (!await assetDB.get(assetId)) {
        const [preview, thumb] = await Promise.all([previewSize, thumbnailSize].map((size) => fetchBlob(
            `${item.baseUrl}=w${size.width}-h${size.height}${suffix}`,
            request.accessToken,
            item.mimeType,
        )));
        await assetDB.addIfAbsent({
            id: assetId,
            original,
            preview,
            thumb,
            filename: item.filename,
            mimeType,
            width: item.width,
            height: item.height,
            sourceId: 'google-photos',
            sourceImageId: item.sourceImageId,
            createdAt: item.createdAt ?? Date.now(),
        });
    }

    return {
        assetId,
        sourceImageId: item.sourceImageId,
        filename: item.filename,
        mimeType,
        width: item.width,
        height: item.height,
        createdAt: item.createdAt,
        thumbnailWidth: thumbnailSize.width,
        thumbnailHeight: thumbnailSize.height,
    };
};

self.onmessage = async (event: MessageEvent<GooglePhotosImportWorkerRequest>) => {
    try {
        const imported: GooglePhotosImportedAsset[] = [];
        for (const item of event.data.items) {
            const asset = await importItem(item, event.data);
            imported.push(asset);
            self.postMessage({ event: 'progress', asset } satisfies GooglePhotosImportWorkerResponse);
        }

        self.postMessage({
            event: 'complete',
            imported,
        } satisfies GooglePhotosImportWorkerResponse);
    } catch (error) {
        self.postMessage({
            event: 'error',
            error: error instanceof Error ? error.message : 'Google Photos import failed',
        } satisfies GooglePhotosImportWorkerResponse);
    }
};
