/**
 * Imports from Google Photos on the server, which also adds the photos to the album in the end. The
 * device only asks how far it is, so the app can be closed. While the album is open, the device adds
 * finished photos by itself: they appear one by one, and updated ones can be undone.
 * Running imports are remembered in IndexedDB, to go on with that when the album is opened again.
 */
import { settingsDB } from '../../db';
import { SourceUserError } from '../../sources/types';
import { useAlbumStore } from '../../states/albumStore';
import { addNotice, useSyncStore } from '../../states/syncStore';
import type { PoolImage } from '../../types';
import type {
    GoogleConnectRequest, GoogleDisconnectAnswer, GoogleImportAnswer, GoogleImportRequest, PickerSession,
} from '../../types/server';
import { isEmptyAlbum } from '../../utils/albumAssets';
import { parseDurationMs } from '../../utils/duration';
import { findNewImages, toPoolImage } from '../../utils/importedPhotos';
import { updatePlacedPhotos } from '../photoUpdate';
import { immediatelyFlushSave } from '../storage';
import { callFunction, canStoreAssets, ServerRefusedError } from './assetApi';
import { requestSync } from './assetSync';
import { followAlbum } from './followedImports';
import { ServerUnavailableError } from './serverApi';

const DEFAULT_PICKING_CHECK_MS = 3000;
const DEFAULT_PICKING_TIMEOUT_MS = 10 * 60_000;
const PROGRESS_CHECK_MS = 1500;
const MAX_PROGRESS_CHECK_MS = 5000;
/** The server forgets imports after a while, so there is no point in asking for older ones. */
const GIVE_UP_MS = 24 * 60 * 60_000;

const { getState, setState } = useSyncStore;
const getAlbum = () => useAlbumStore.getState().album;

/**
 * Where photos for the open album are imported. An album that is not synced has to work without the
 * server, so its photos are stored on this device. An empty album is synced once it has photos.
 */
export function getImportPlace(): 'server' | 'device' | 'unknown' {
    const { account, albums, googlePhotos } = getState();
    const album = getAlbum();
    if (!account || account.isEnabled === false || !album) return 'device';
    if (!albums[album.id] && !isEmptyAlbum(album)) return 'device';
    if (account.isEnabled === null || googlePhotos === null) return 'unknown';
    return googlePhotos === 'unavailable' ? 'device' : 'server';
}

export async function loadImportPlace(): Promise<'server' | 'device'> {
    await canStoreAssets();
    return getImportPlace() === 'server' ? 'server' : 'device';
}

// ─── Access to Google ────────────────────────────────────────────────

export const isServerConnected = (): boolean => getState().googlePhotos === 'connected';

export async function connectServer(code: string): Promise<void> {
    await callFunction<object>('google-connect', 'POST', { code } satisfies GoogleConnectRequest);
    setState({ googlePhotos: 'connected' });
}

/** @returns Whether Google was told, too. */
export async function disconnectServer(): Promise<boolean> {
    const { isRevoked } = await callFunction<GoogleDisconnectAnswer>('google-disconnect', 'POST', {});
    setState({ googlePhotos: 'disconnected' });
    return isRevoked;
}

/** Turns the end of the access to Google into a message for the user. */
async function callGoogle<T>(name: string, body: object): Promise<T> {
    try {
        return await callFunction<T>(name, 'POST', body);
    } catch (error) {
        if (!(error instanceof ServerRefusedError) || error.code !== 'google-not-connected') throw error;
        setState({ googlePhotos: 'disconnected' });
        throw new SourceUserError('Your Google sign-in has expired. Retry to sign in again.');
    }
}

export const createServerSession = (): Promise<PickerSession> => callGoogle('google-session', {});

// ─── Imports ─────────────────────────────────────────────────────────

interface PendingImport {
    sessionId: string;
    albumId: string;
    startedAt: number;
    /** How often to ask, and until when, while the user is picking. */
    pickingCheckMs: number;
    pickingEndsAt: number;
}

const pendingKey = (ownerId: string) => `googleImports:${ownerId}`;

async function readPending(ownerId: string): Promise<PendingImport[]> {
    return JSON.parse(await settingsDB.get(pendingKey(ownerId)) ?? '[]') as PendingImport[];
}

/** Tabs share the list, so only one may change it at a time. */
async function changePending(ownerId: string, change: (pending: PendingImport[]) => PendingImport[]): Promise<void> {
    await navigator.locks.request('google-imports', async () => {
        await settingsDB.set(pendingKey(ownerId), JSON.stringify(change(await readPending(ownerId))));
    });
}

/** Adds photos to the open album. Leaves alone what it has already, which may be selected right now. */
function addToOpenAlbum(photos: PoolImage[]): void {
    const images = findNewImages(getAlbum()?.imagePool ?? [], photos);
    if (images.length > 0) useAlbumStore.getState().addToPool(images);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const nameFailed = (filenames: string[]): string => {
    const shown = filenames.slice(0, 5).join(', ') + (filenames.length > 5 ? ` and ${filenames.length - 5} more` : '');
    return `${filenames.length === 1 ? '1 photo' : `${filenames.length} photos`} could not be imported from Google Photos: ${shown}. `
        + 'Pick them again to retry.';
};

/** Imports that this tab follows, by session. */
const followed = new Map<string, Promise<void>>();
const progress = new Map<string, { doneCount: number; totalCount: number }>();

function publishProgress(sessionId: string, value: { doneCount: number; totalCount: number } | null): void {
    if (value) progress.set(sessionId, value);
    else progress.delete(sessionId);
    const all = [...progress.values()];
    setState({
        googleImport: all.length === 0 ? null : {
            doneCount: all.reduce((sum, { doneCount }) => sum + doneCount, 0),
            totalCount: all.reduce((sum, { totalCount }) => sum + totalCount, 0),
        },
    });
}

async function followImport(ownerId: string, pending: PendingImport): Promise<void> {
    const { sessionId, albumId } = pending;
    const isOver = () => changePending(ownerId, (all) => all.filter((other) => other.sessionId !== sessionId));
    const addedIds = new Set<string>();
    let checkMs = PROGRESS_CHECK_MS;
    let isFirstAnswer = true;

    // Signing out or opening another album ends this. The import is resumed when both are back.
    while (getState().account?.id === ownerId && getAlbum()?.id === albumId) {
        let answer: GoogleImportAnswer;
        try {
            answer = await callGoogle('google-import', { sessionId, albumId } satisfies GoogleImportRequest);
        } catch (error) {
            // For example, the connection breaks off while the phone is asleep.
            if (error instanceof ServerUnavailableError && Date.now() < pending.startedAt + GIVE_UP_MS) {
                await wait(MAX_PROGRESS_CHECK_MS);
                continue;
            }
            await isOver();
            throw error;
        }
        if (getState().account?.id !== ownerId || getAlbum()?.id !== albumId) return;

        if (answer.status === 'expired') {
            await isOver();
            throw new SourceUserError('The Google Photos window has expired. Please pick the photos again.');
        }
        if (answer.status === 'picking') {
            isFirstAnswer = false;
            if (Date.now() > pending.pickingEndsAt) {
                await isOver();
                throw new SourceUserError('No photos were picked in Google Photos.');
            }
            await wait(pending.pickingCheckMs);
            continue;
        }

        const { status, isInAlbum, totalCount, photos, failedFilenames } = answer;
        // It ended while the app was closed. Syncing gets the album, which may have been edited elsewhere since.
        if (isFirstAnswer && status === 'done' && isInAlbum) {
            await isOver();
            if (failedFilenames.length > 0) addNotice(nameFailed(failedFilenames));
            return;
        }
        isFirstAnswer = false;
        const finished = photos.filter(({ sourceImageId }) => !addedIds.has(sourceImageId));
        finished.forEach(({ sourceImageId }) => addedIds.add(sourceImageId));
        addToOpenAlbum(finished.map(toPoolImage));
        publishProgress(sessionId, { doneCount: photos.length + failedFilenames.length, totalCount });
        if (status === 'done') {
            // All at once, so that one undo takes it back.
            await updatePlacedPhotos(albumId, 'Google Photos', photos.map(toPoolImage));
            const album = getAlbum();
            // Before syncing gets the server's version, which has the photos as well.
            if (album?.id === albumId) await immediatelyFlushSave(album);
            await isOver();
            if (failedFilenames.length > 0) addNotice(nameFailed(failedFilenames));
            return;
        }
        await wait(checkMs);
        checkMs = Math.min(checkMs * 1.2, MAX_PROGRESS_CHECK_MS);
    }
}

function follow(ownerId: string, pending: PendingImport): Promise<void> {
    const { sessionId } = pending;
    const running = followed.get(sessionId);
    if (running) return running;
    const following = (async () => {
        // If two tabs added the photos to the same album, that would be a conflict.
        await navigator.locks.request(`google-import-${sessionId}`, { ifAvailable: true }, async (lock) => {
            if (!lock) return;
            const endFollowing = followAlbum(pending.albumId);
            await followImport(ownerId, pending).finally(endFollowing);
            requestSync();
        });
    })().finally(() => {
        followed.delete(sessionId);
        publishProgress(sessionId, null);
    });
    followed.set(sessionId, following);
    return following;
}

/** Waits until the user has picked photos and the server has imported them into the open album. */
export async function importOnServer(session: PickerSession): Promise<void> {
    const { account } = getState();
    const album = getAlbum();
    if (!account || !album || !session.id) throw new Error('There is no album or no session to import into');
    const { pollInterval, timeoutIn } = session.pollingConfig ?? {};
    const pending: PendingImport = {
        sessionId: session.id,
        albumId: album.id,
        startedAt: Date.now(),
        pickingCheckMs: parseDurationMs(pollInterval) || DEFAULT_PICKING_CHECK_MS,
        pickingEndsAt: Date.now() + (parseDurationMs(timeoutIn) || DEFAULT_PICKING_TIMEOUT_MS),
    };
    await changePending(account.id, (all) => [...all, pending]);
    await follow(account.id, pending);
}

/** Continues imports for the open album that this tab does not follow yet. Never rejects. */
export async function resumeGoogleImports(): Promise<void> {
    const { account } = getState();
    if (!account) return;
    try {
        const all = await readPending(account.id);
        if (all.length === 0) return;
        const isOutdated = ({ startedAt }: PendingImport) => Date.now() > startedAt + GIVE_UP_MS;
        if (all.some(isOutdated)) await changePending(account.id, (current) => current.filter((item) => !isOutdated(item)));
        const albumId = getAlbum()?.id;
        await Promise.all(all.filter((item) => !isOutdated(item) && item.albumId === albumId)
            .map((item) => follow(account.id, item)));
    } catch (error) {
        console.warn('An import from Google Photos was not resumed:', error);
    }
}
