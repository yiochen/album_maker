/** Exports on the server. They go on while the app is closed, and are kept for some days. */
import { albumSyncDB, hasUnsyncedChanges } from '../../db';
import { SourceUserError } from '../../sources/types';
import { useSyncStore } from '../../states/syncStore';
import type {
    ExportCreateRequest, ExportDeleteRequest, ExportListAnswer, ExportListRequest, ServerExport,
} from '../../types/server';
import { ADD_SCOPE, PICK_SCOPE, requestGoogleCode } from '../googleSignIn';
import { callFunction, canStoreAssets, ServerRefusedError } from './assetApi';
import { connectServer } from './googleImport';
import { ORIGINALS_MISSING } from './pendingPhotos';
import { ServerUnavailableError } from './serverApi';
import { syncNow } from './syncService';

/** How long to wait for the latest changes and photos to arrive on the server. */
const SYNC_TIMEOUT_MS = 60_000;
const SYNC_CHECK_MS = 1000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether the server can export the album. Null until it has said so. */
export const useCanExportOnServer = (albumId: string | undefined): boolean | null => (
    useSyncStore(({ account, albums, canExport }) => {
        const album = albumId ? albums[albumId] : undefined;
        if (!account?.isEnabled || !album || album.isAwaitingPhotos) return false;
        return canExport;
    })
);

/** Finds out what the server can do. Never rejects. */
export const loadServerAbilities = (): Promise<unknown> => (
    canStoreAssets().catch((error) => console.warn('The server did not say what it can do:', error))
);

/** Waits until the server has the album as it is on this device, with all photos. Returns the revision. */
async function waitUntilSynced(albumId: string): Promise<number> {
    const endsAt = Date.now() + SYNC_TIMEOUT_MS;
    for (;;) {
        await syncNow();
        const { phase, photoUploads, albums } = useSyncStore.getState();
        const sync = await albumSyncDB.get(albumId);
        const uploads = photoUploads[albumId];
        if (sync && !hasUnsyncedChanges(sync) && !uploads) return sync.rev;
        if (phase === 'waiting') throw new ServerUnavailableError('The album could not be synced');
        if (uploads?.pendingCount === 0) {
            throw new SourceUserError('Some photos could not be uploaded, so the server can’t export this album.');
        }
        if (Date.now() > endsAt) {
            if (albums[albumId]?.isAwaitingOriginals) throw new SourceUserError(ORIGINALS_MISSING);
            throw new SourceUserError(uploads
                ? `The server is still waiting for ${uploads.pendingCount === 1 ? '1 photo' : `${uploads.pendingCount} photos`}. Retry when they are uploaded.`
                : 'The album is still being synced. Retry in a moment.');
        }
        await wait(SYNC_CHECK_MS);
    }
}

function explain(error: unknown): unknown {
    if (error instanceof ServerUnavailableError) return new SourceUserError('The server can’t be reached.');
    if (!(error instanceof ServerRefusedError)) return error;
    if (error.code === 'unsupported-text') {
        const hint = /\p{Script=Han}/u.test(error.detail ?? '')
            ? '. Pick one of the Chinese fonts for them. Some of those only have Simplified characters.' : '';
        return new SourceUserError(`The server has no font for these characters: ${error.detail}${hint}`);
    }
    if (error.code === 'album-changed') return new SourceUserError('The album has just changed on another device. Check it, then retry.');
    if (error.code === 'not-uploaded') return new SourceUserError('Some photos are not on the server yet. Retry in a moment.');
    if (error.code === 'google-not-connected') {
        useSyncStore.setState({ googleAlbums: 'disconnected' });
        return new SourceUserError('Your Google sign-in has expired. Retry to sign in again.');
    }
    return error;
}

/**
 * Lets the server add albums to the user's Google Photos. Call it straight from a tap, because it opens
 * Google's sign-in window. Asks for picking photos too, so that importing goes on working with the new access.
 */
export async function connectGoogleAlbums(): Promise<void> {
    await connectServer(await requestGoogleCode([PICK_SCOPE, ADD_SCOPE]), 'export');
    if (useSyncStore.getState().googleAlbums !== 'connected') {
        throw new SourceUserError('Google Photos can’t take the album, because adding to your library was not allowed. Retry and allow it.');
    }
}

/** Starts an export of the album as it is now. Throws a `SourceUserError` if the user can do something about a failure. */
export async function startServerExport(albumId: string, request: Omit<ExportCreateRequest, 'albumId' | 'rev'>): Promise<ServerExport> {
    try {
        const rev = await waitUntilSynced(albumId);
        return await callFunction<ServerExport>('export-create', 'POST', { ...request, albumId, rev } satisfies ExportCreateRequest);
    } catch (error) {
        throw explain(error);
    }
}

export const listServerExports = async (albumId: string): Promise<ServerExport[]> => (
    (await callFunction<ExportListAnswer>('export-list', 'POST', { albumId } satisfies ExportListRequest)).exports
);

export async function deleteServerExport(id: string): Promise<void> {
    await callFunction<object>('export-delete', 'POST', { id } satisfies ExportDeleteRequest);
}
