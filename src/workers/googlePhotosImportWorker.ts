import { calculateThumbnailSize } from '../utils/imageUtils';
import { computeAssetId } from '../utils/assets';
import { assetDB } from '../db';
import type {
    GooglePhotosImportWorkerRequest,
    GooglePhotosImportWorkerResponse,
    GooglePhotosImportedAsset,
    GooglePhotosImportItem,
} from './googlePhotosImportTypes';

const PREVIEW_MAX_DIMENSION = 1024;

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
    const createdAt = item.createdAt ?? Date.now();

    // The Asset ID comes from the original's bytes, so the original has to be fetched first.
    const original = await fetchBlob(`${item.baseUrl}=d`, request.accessToken, item.mimeType);
    const assetId = await computeAssetId(original);

    if (!await assetDB.get(assetId)) {
        const [preview, thumb] = await Promise.all([previewSize, thumbnailSize].map((size) => fetchBlob(
            `${item.baseUrl}=w${size.width}-h${size.height}`,
            request.accessToken,
            item.mimeType,
        )));
        await assetDB.addIfAbsent({
            id: assetId,
            original,
            preview,
            thumb,
            filename: item.filename,
            mimeType: item.mimeType,
            width: item.width,
            height: item.height,
            sourceId: 'google-photos',
            sourceImageId: item.sourceImageId,
            createdAt,
        });
    }

    return {
        assetId,
        sourceImageId: item.sourceImageId,
        filename: item.filename,
        mimeType: item.mimeType,
        width: item.width,
        height: item.height,
        createdAt,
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
