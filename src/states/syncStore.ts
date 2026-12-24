import { create } from 'zustand';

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
    listVersion: 0,
    notice: null,
    set,
}));

/** Select the signed-in account */
export const useAccount = () => useSyncStore((state) => state.account);

/** Select a value that changes when the list of stored albums has to be read again */
export const useAlbumListVersion = () => useSyncStore((state) => state.listVersion);

/** Select how an album is synced, or null when signed out */
export const useAlbumSyncStatus = (albumId: string | undefined): AlbumSyncStatus | null => (
    useSyncStore(({ account, phase, albums, failedAlbumIds }) => {
        if (!account || !albumId) return null;
        const album = albums[albumId];
        if (!account.isEnabled || !album) return 'local';
        if (failedAlbumIds.includes(albumId)) return 'failed';
        if (album.isSynced) return 'synced';
        return phase === 'waiting' ? 'waiting' : 'syncing';
    })
);
