export interface GooglePhotosImportItem {
    sourceImageId: string;
    filename: string;
    mimeType: string;
    baseUrl: string;
    /** Of a video, only the still is imported. */
    isVideo?: boolean;
    width?: number;
    height?: number;
    createdAt?: number;
}

export interface GooglePhotosImportWorkerRequest {
    accessToken: string;
    items: GooglePhotosImportItem[];
    thumbnailMaxWidth: number;
    thumbnailMaxHeight: number;
}

export interface GooglePhotosImportedAsset {
    assetId: string;
    sourceImageId: string;
    filename: string;
    mimeType: string;
    width?: number;
    height?: number;
    /** When it was taken, if known. */
    createdAt?: number;
    thumbnailWidth: number;
    thumbnailHeight: number;
}

export interface GooglePhotosImportWorkerResponse {
    event: 'progress' | 'complete' | 'error';
    /** The photo that just finished importing, on `progress`. */
    asset?: GooglePhotosImportedAsset;
    imported?: GooglePhotosImportedAsset[];
    error?: string;
}
