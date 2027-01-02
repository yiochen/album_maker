/** Types shared by the app and the Netlify Functions. */
import type { AssetSize } from '../utils/assets';
import type { AlbumSettings, PoolImage, Spread, VideoRef } from './index';

/** Answer of `GET /.netlify/functions/account`. */
export interface AccountInfo {
    email: string;
    /** Whether the image storage is set up on the server. Without it, photos stay on the device. */
    isStorageConfigured: boolean;
    googlePhotos: GooglePhotosAccess;
    /** The same for saving exports to the user's Google Photos, which needs more access. */
    googleAlbums: GooglePhotosAccess;
    /** Whether the server can export albums. */
    canExport: boolean;
}

/**
 * Whether the server can import from the user's Google Photos. `unavailable`: it is not set up for
 * that, so photos are imported on the device. `disconnected`: the user has to sign in to Google.
 */
export type GooglePhotosAccess = 'unavailable' | 'disconnected' | 'connected';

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
    /** `original` is the untouched file, which browsers may not be able to show. */
    items: { id: string; size: AssetSize | 'original' }[];
}

export interface AssetUrlsAnswer {
    /** One for each requested item, in the same order. Null if the server does not have it, or not yet. */
    urls: (string | null)[];
    /** When the URLs stop working, in ms since 1970. */
    expiresAt: number;
}

/** Most items in one request for URLs. More IDs would not fit in the address of the database query. */
export const MAX_ASSET_URLS = 50;

/** Deleted albums can be restored for this long, on the server and on the device. */
export const TRASH_DAYS = 30;

/** Largest original the server takes. */
export const MAX_ASSET_BYTES = 200 * 1024 * 1024;

/** Body of `POST /.netlify/functions/google-connect`. */
export interface GoogleConnectRequest {
    /** From the sign-in window of Google. */
    code: string;
    /** What the access is needed for. */
    purpose: 'import' | 'export';
}

/** Answer of `POST /.netlify/functions/google-connect`: what the access is good for. */
export type GoogleConnectAnswer = Pick<AccountInfo, 'googlePhotos' | 'googleAlbums'>;

/** Answer of `POST /.netlify/functions/google-disconnect`. The server has forgotten the access in any case. */
export interface GoogleDisconnectAnswer {
    /** Whether Google was told as well. */
    isRevoked: boolean;
}

/** Session of the Google Photos picker, as Google describes it. Answer of `POST /.netlify/functions/google-session`. */
export interface PickerSession {
    id?: string;
    pickerUri?: string;
    /** Whether the user has finished picking. */
    mediaItemsSet?: boolean;
    /** Durations such as "5s". */
    pollingConfig?: { pollInterval?: string; timeoutIn?: string };
}

/** Body of `POST /.netlify/functions/google-import`, to be sent again until everything is imported. */
export interface GoogleImportRequest {
    /** ID of the picker session. */
    sessionId: string;
    /** The album the photos are for. The server adds them to it when it has them all. */
    albumId: string;
}

/** Column `imported` of an album. While `rev` is its revision, nothing but imports has changed it since `baseRev`. */
export interface AlbumImport {
    rev: number;
    baseRev: number;
    /** The client-made version that `baseRev` was saved as. */
    baseSaveId: string | null;
    /** What was added since. */
    photos: PoolImage[];
}

export interface GoogleImportedPhoto {
    /** ID of the photo at Google. */
    sourceImageId: string;
    assetId: string;
    filename: string;
    mimeType: string;
    width: number;
    height: number;
    /** When it was taken, in ms since 1970. */
    createdAt?: number;
    /** If the photo is the still of a video. The server may still be copying the video. */
    video?: VideoRef;
}

/** Largest video the server keeps. Of larger ones, only the still is imported. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Body of `POST /.netlify/functions/video-urls`. */
export interface VideoUrlsRequest {
    /** `VideoRef.id` */
    id: string;
}

/** The URLs work for an hour. */
export interface VideoUrlsAnswer {
    /** `missing`: the video is not there and will not come, unless it is picked again. */
    status: 'copying' | 'ready' | 'missing';
    /** Small version, for finding a frame. It comes first, but Google does not make one of every video. */
    smallUrl: string | null;
    fullUrl: string | null;
}

/** A photo that the user has picked, before the server has imported it. */
export interface GooglePickedPhoto {
    /** ID of the photo at Google. */
    id: string;
    filename: string;
    mimeType: string;
    /** Works for an hour, together with the token and a size. */
    baseUrl: string;
    /** Size of the original. Google does not say whether it is turned already. */
    width?: number;
    height?: number;
    /** In ms since 1970. */
    createdAt?: number;
    /** If it is a video. */
    video?: VideoRef;
}

/** Body of `POST /.netlify/functions/google-picked`. */
export interface GooglePickedRequest {
    /** ID of the picker session. */
    sessionId: string;
}

/** What the device needs to get small versions from Google by itself. */
export type GooglePickedAnswer =
    /** The user is still picking. */
    | { status: 'picking' }
    /** The session is over, so the import on the server has to do. */
    | { status: 'expired' }
    /** `token` can only read what this user has picked, and runs out within an hour. Never store it. */
    | { status: 'picked'; token: string; photos: GooglePickedPhoto[] };

export type GoogleImportAnswer =
    /** The user is still picking. */
    | { status: 'picking' }
    /** The server does not know the session, or it has run out. */
    | { status: 'expired' }
    | {
        status: 'running' | 'done';
        /** Whether the server has added the photos to the album. */
        isInAlbum: boolean;
        /** 0 until Google has said what was picked. */
        totalCount: number;
        /** Those that are finished so far. */
        photos: GoogleImportedPhoto[];
        failedFilenames: string[];
    };

/** `pdf`: one file with all pages. The others make a ZIP file with an image of each page. */
export type ExportFormat = 'jpeg' | 'png' | 'pdf';

/** Body of `POST /.netlify/functions/export-create`. Answered with a `ServerExport`. */
export interface ExportCreateRequest {
    albumId: string;
    /** Revision of the album to export. It must still be the current one. */
    rev: number;
    /** Name of the ZIP or PDF file without extension, or of the album in Google Photos. */
    name: string;
    /** Makes a new album in the user's Google Photos, instead of a file. Not for PDF. */
    isForGoogle?: boolean;
    format: ExportFormat;
    /** 0 to 1. Not for PNG. */
    quality: number;
    /** In the order of the PDF's pages. A PDF does not contain the filenames, but failed pages are listed with them. */
    files: { spreadId: string; side: 'left' | 'right' | null; filename: string }[];
}

/** Body of `POST /.netlify/functions/export-list`. */
export interface ExportListRequest {
    albumId: string;
}

/** Newest first. */
export interface ExportListAnswer {
    exports: ServerExport[];
}

/** Body of `POST /.netlify/functions/export-delete`. Also stops an export that is still running. */
export interface ExportDeleteRequest {
    id: string;
}

/** `not-connected`: the access has run out. `storage-full`: the user's storage at Google. */
export type GoogleExportProblem = 'not-connected' | 'storage-full' | 'refused';

export interface ServerExport {
    id: string;
    name: string;
    format: ExportFormat;
    /** `failed`: there is no file to download. With `done`, single pages may still be missing. */
    status: 'running' | 'done' | 'failed';
    /** Pages or spreads, including failed ones. */
    doneCount: number;
    totalCount: number;
    failedFilenames: string[];
    /** In ms since 1970. */
    createdAt: number;
    /** Only if it goes to Google Photos. */
    google?: {
        /** Null until the album was created. */
        albumUrl: string | null;
        /** Pages or spreads in the album so far. */
        addedCount: number;
        /** Why Google did not take all of them. */
        problem: GoogleExportProblem | null;
    };
    /** Only when it is done, and not for Google Photos. The URL works for an hour, and the file is deleted at `expiresAt`. */
    download?: { url: string; bytes: number; expiresAt: number };
}

/** Most pages or spreads in one export. */
export const MAX_EXPORT_FILES = 400;

/** Body of `POST /.netlify/functions/share-view`. The only function that needs no account. */
export interface SharedAlbumRequest {
    code: string;
}

/** What people with a share link get to see of an album. */
export interface SharedAlbum {
    name: string;
    /** Changes with the album. */
    rev: number;
    settings: AlbumSettings;
    spreads: Spread[];
    /** Signed URL of the 1024 px version by Asset ID. Photos that the server lacks are missing. */
    photoUrls: Record<string, string>;
    /** When the URLs stop working. */
    expiresAt: number;
}

export interface ServerError {
    error: string;
    code:
        | 'not-configured' | 'not-signed-in' | 'not-enabled' | 'unavailable' | 'method-not-allowed'
        | 'bad-request' | 'not-uploaded' | 'google-not-connected'
        | 'album-changed' | 'unsupported-text' | 'not-found';
}
