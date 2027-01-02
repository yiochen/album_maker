import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { GooglePhotosAccess } from '../types/server';

export interface Account {
    id: string;
    email: string;
    /** Whether the account may use the server. Null until the server has said so. */
    isEnabled: boolean | null;
}

export type AlbumSyncStatus = 'synced' | 'syncing' | 'waiting' | 'failed' | 'local';

export interface LocalUploadProgress {
    albumCount: number;
    photoCount: number;
    bytes: number;
    /** Photos that were given up after some attempts. */
    failedCount: number;
    isWaitingForWifi: boolean;
}

interface SyncState {
    /** Null when signed out. */
    account: Account | null;
    /** `waiting`: the server can't be reached, and the next attempt is scheduled. */
    phase: 'idle' | 'syncing' | 'waiting';
    /**
     * Albums that are synced with this account, and whether the server has their latest version.
     * `isAwaitingOriginals`: it is only sent once the server has imported its photos from Google.
     */
    albums: Record<string, { isSynced: boolean; isAwaitingPhotos?: boolean; isAwaitingOriginals?: boolean }>;
    failedAlbumIds: string[];
    /** Synced albums with photos that are not on the server. */
    photoUploads: Record<string, { pendingCount: number; failedCount: number }>;
    uploadPhase: 'idle' | 'uploading' | 'waiting';
    /** Progress of uploading albums from before signing in. Null if there is nothing to upload. */
    localUpload: LocalUploadProgress | null;
    isLocalUploadOpen: boolean;
    /** Whether the server stores photos. Null until it has said so. */
    arePhotosSynced: boolean | null;
    /** Whether the server can import from Google Photos. Null until it has said so. */
    googlePhotos: GooglePhotosAccess | null;
    /** Whether the server can save exports to Google Photos. Null until it has said so. */
    googleAlbums: GooglePhotosAccess | null;
    /** Whether the server can export albums. Null until it has said so. */
    canExport: boolean | null;
    /** Photos that the server is importing from Google Photos. Null if there are none. */
    googleImport: { doneCount: number; totalCount: number } | null;
    /** Changes when photos have arrived on the server that could not be shown before. */
    imageVersion: number;
    /** Changes whenever the stored albums may have changed, so that lists can read them again. */
    listVersion: number;
    /** Something the user should know, shown until they dismiss it. */
    notice: string | null;
    set: (state: Partial<Omit<SyncState, 'set'>>) => void;
}

/** What the interface shows about the account and sync. Only `services/sync` changes it. */
export const useSyncStore = create<SyncState>((set) => ({
    account: null,
    phase: 'idle',
    albums: {},
    failedAlbumIds: [],
    photoUploads: {},
    uploadPhase: 'idle',
    localUpload: null,
    isLocalUploadOpen: false,
    arePhotosSynced: null,
    googlePhotos: null,
    googleAlbums: null,
    canExport: null,
    googleImport: null,
    imageVersion: 0,
    listVersion: 0,
    notice: null,
    set,
}));

/** Select the signed-in account */
export const useAccount = () => useSyncStore((state) => state.account);

/** Select a value to use as `key` of images, so that they load again when missing photos have arrived */
export const useImageVersion = () => useSyncStore((state) => state.imageVersion);

/** Select a value that changes when the list of stored albums has to be read again */
export const useAlbumListVersion = () => useSyncStore((state) => state.listVersion);

/** Select how an album is synced, or null when signed out */
export const useAlbumSyncStatus = (albumId: string | undefined): AlbumSyncStatus | null => (
    useSyncStore(({ account, phase, albums, failedAlbumIds, photoUploads, uploadPhase, arePhotosSynced, localUpload }) => {
        if (!account || !albumId) return null;
        const album = albums[albumId];
        if (!account.isEnabled || !album) return 'local';
        if (failedAlbumIds.includes(albumId)) return 'failed';
        if (album.isAwaitingPhotos) {
            return localUpload?.isWaitingForWifi || uploadPhase === 'waiting' ? 'waiting' : 'syncing';
        }
        const photos = arePhotosSynced === false ? undefined : photoUploads[albumId];
        if (album.isSynced && photos) {
            if (photos.pendingCount === 0) return 'failed';
            return uploadPhase === 'waiting' ? 'waiting' : 'syncing';
        }
        if (album.isSynced) return 'synced';
        return phase === 'waiting' ? 'waiting' : 'syncing';
    })
);

/** Select the upload progress of an album's photos, or null if nothing is left to upload */
export const useAlbumPhotoUploads = (albumId: string | undefined) => (
    useSyncStore(useShallow(({ albums, arePhotosSynced, photoUploads, uploadPhase, localUpload }) => {
        const uploads = albumId && arePhotosSynced ? photoUploads[albumId] : undefined;
        if (!uploads) return null;
        const isWaitingForWifi = !!albums[albumId!]?.isAwaitingPhotos && !!localUpload?.isWaitingForWifi;
        return { ...uploads, waitingFor: uploadPhase === 'waiting' ? 'a connection' : isWaitingForWifi ? 'Wi-Fi' : null };
    }))
);

/** Add to what the user should know, without replacing what they have not dismissed yet */
export const addNotice = (text: string) => useSyncStore.setState(({ notice }) => ({ notice: notice ? `${notice} ${text}` : text }));
