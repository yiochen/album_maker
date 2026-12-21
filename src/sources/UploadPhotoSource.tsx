import React from 'react';
import type { PhotoSource, SourceImage, FetchImagesResult, FetchImagesOptions } from './types';
import { assetDB } from '../db';
import { UploadIcon } from '../components/icons/UploadIcon';

class UploadPhotoSource implements PhotoSource {
    readonly id = 'uploaded';
    readonly name = 'Upload';
    readonly icon = <UploadIcon width="20" height="20" />;
    readonly requiresAuth = false;

    isAuthenticated(): boolean {
        return true;
    }

    async connect(): Promise<void> {
        // No authentication needed
        return Promise.resolve();
    }

    disconnect(): void {
        // No-op
    }

    async fetchImages(options?: FetchImagesOptions): Promise<FetchImagesResult> {
        const records = (await assetDB.getAll()).filter(record => record.sourceId === this.id);
        const pageSize = Math.max(1, options?.pageSize ?? records.length);
        const startIndex = Number.parseInt(options?.pageToken ?? '0', 10);
        const safeStartIndex = Number.isFinite(startIndex) ? Math.max(0, startIndex) : 0;
        const paginatedRecords = records.slice(safeStartIndex, safeStartIndex + pageSize);

        const images: SourceImage[] = paginatedRecords.map(record => ({
            id: record.sourceImageId,
            sourceId: this.id,
            filename: record.filename,
            mimeType: record.mimeType,
            width: record.width,
            height: record.height,
            createdAt: record.createdAt,
            assetId: record.id,
        }));

        const nextPageIndex = safeStartIndex + paginatedRecords.length;
        const hasMore = nextPageIndex < records.length;

        return {
            images,
            hasMore,
            nextPageToken: hasMore ? String(nextPageIndex) : undefined,
        };
    }
}

export const uploadPhotoSource = new UploadPhotoSource();
