/** Types shared by the app and the Netlify Functions. */
import type { AssetSize } from '../utils/assets';

/** Answer of `GET /.netlify/functions/account`. */
export interface AccountInfo {
    email: string;
    /** Whether the image storage is set up on the server. Without it, photos stay on the device. */
    isStorageConfigured: boolean;
}

/** Body of `POST /.netlify/functions/asset-upload`. */
export interface AssetUploadRequest {
    /** Asset ID. */
    id: string;
    mimeType: string;
    /** Size of the file that is about to be uploaded. */
    bytes: number;
    width?: number;
    height?: number;
    sourceId?: string;
    sourceImageId?: string;
}

/** Answer of `POST /.netlify/functions/asset-upload`: what is left to do. */
export type AssetUploadAnswer =
    /** Nothing. The server has all sizes. */
    | { status: 'ready' }
    /** The original has arrived. Only the commit is missing. */
    | { status: 'uploaded' }
    /** PUT the original to `url`, then commit it. */
    | { status: 'needed'; url: string };

/** Body of `POST /.netlify/functions/asset-commit`. Answers 202, and the asset gets `ready` later. */
export interface AssetCommitRequest {
    id: string;
    bytes: number;
    /**
     * `sha256-<hex>` of the uploaded file, if that is not the Asset ID. Devices only kept the JPEG
     * version of older HEIC photos, while the Asset ID is that of the HEIC file.
     */
    contentId?: string;
}

/** Body of `POST /.netlify/functions/asset-urls`. */
export interface AssetUrlsRequest {
    items: { id: string; size: AssetSize }[];
}

export interface AssetUrlsAnswer {
    /** One for each requested item, in the same order. Null if the server does not have it, or not yet. */
    urls: (string | null)[];
    /** When the URLs stop working, in ms since 1970. */
    expiresAt: number;
}

/** Most items in one request for URLs. More IDs would not fit in the address of the database query. */
export const MAX_ASSET_URLS = 50;

/** Largest original the server takes. */
export const MAX_ASSET_BYTES = 200 * 1024 * 1024;

export interface ServerError {
    error: string;
    code:
        | 'not-configured' | 'not-signed-in' | 'not-enabled' | 'unavailable' | 'method-not-allowed'
        | 'bad-request' | 'not-uploaded';
}
