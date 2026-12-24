import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';

export interface Account {
    id: string;
    email: string;
    /** Whether the account may use the server. Null until the server has said so. */
    isEnabled: boolean | null;
}

export type AlbumSyncStatus = 'synced' | 'syncing' | 'waiting' | 'failed' | 'local';

interface SyncState {
    /** Null when signed out. */
    account: Account | null;
    /** `waiting`: the server can't be reached, and the next attempt is scheduled. */
    phase: 'idle' | 'syncing' | 'waiting';
    /** Albums that are synced with this account, and whether the server has their latest version. */
    albums: Record<string, { isSynced: boolean }>;
    failedAlbumIds: string[];
    /** Synced albums with photos that are not on the server. */
    photoUploads: Record<string, { pendingCount: number; failedCount: number }>;
    uploadPhase: 'idle' | 'uploading' | 'waiting';
    /** Whether the server stores photos. Null until it has said so. */
    arePhotosSynced: boolean | null;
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
    arePhotosSynced: null,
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
    useSyncStore(({ account, phase, albums, failedAlbumIds, photoUploads, uploadPhase, arePhotosSynced }) => {
        if (!account || !albumId) return null;
        const album = albums[albumId];
        if (!account.isEnabled || !album) return 'local';
        if (failedAlbumIds.includes(albumId)) return 'failed';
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
    useSyncStore(useShallow(({ arePhotosSynced, photoUploads, uploadPhase }) => {
        const uploads = albumId && arePhotosSynced ? photoUploads[albumId] : undefined;
        return uploads ? { ...uploads, isWaiting: uploadPhase === 'waiting' } : null;
    }))
);
