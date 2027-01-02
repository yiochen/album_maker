/**
 * Imports from Google Photos on the server, which also adds the photos to the album in the end. The
 * device only asks how far it is, so the app can be closed. While the album is open, the device adds
 * finished photos by itself: they appear one by one, and updated ones can be undone.
 * New photos appear sooner than that, because the device gets small versions straight from Google.
 * The originals take their place later (see `pendingPhotos.ts`).
 * Running imports are remembered in IndexedDB, to go on with that when the album is opened again.
 */
import { SourceUserError } from '../../sources/types';
import { useAlbumStore } from '../../states/albumStore';
import { addNotice, useSyncStore } from '../../states/syncStore';
import type { PoolImage } from '../../types';
import type {
    GoogleConnectAnswer, GoogleConnectRequest, GoogleDisconnectAnswer, GoogleImportAnswer, GoogleImportRequest, GooglePickedAnswer, GooglePickedRequest,
    PickerSession,
} from '../../types/server';
import { isEmptyAlbum } from '../../utils/albumAssets';
import { PREVIEW_MAX_DIMENSION } from '../../utils/assetSizes';
import { parseDurationMs } from '../../utils/duration';
import { findNewImages, GOOGLE_PHOTOS_SOURCE_ID, photoKey, toPoolImage } from '../../utils/importedPhotos';
import { updatePlacedPhotos } from '../photoUpdate';
import { immediatelyFlushSave } from '../storage';
import { callFunction, canStoreAssets, ServerRefusedError } from './assetApi';
import { requestSync } from './assetSync';
import { followAlbum } from './followedImports';
import { changePending, endPending, readPending } from './pendingImports';
import type { PendingImport } from './pendingImports';
import { addPendingPhoto, findUnfinished, nameList, noteOriginals, settlePendingPhotos } from './pendingPhotos';
import { ServerUnavailableError } from './serverApi';

const DEFAULT_PICKING_CHECK_MS = 3000;
const DEFAULT_PICKING_TIMEOUT_MS = 10 * 60_000;
const PROGRESS_CHECK_MS = 1500;
const MAX_PROGRESS_CHECK_MS = 5000;
/** The server forgets imports after 7 days, so there is no point in asking for older ones. */
const GIVE_UP_MS = 6 * 24 * 60 * 60_000;
/** Small versions from Google at a time. */
const PARALLEL_DOWNLOADS = 6;
/** Photos that arrive within this time are added together, because every change saves the album. */
const ADD_TOGETHER_MS = 250;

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

export async function connectServer(code: string, purpose: GoogleConnectRequest['purpose']): Promise<void> {
    setState(await callFunction<GoogleConnectAnswer>('google-connect', 'POST', { code, purpose } satisfies GoogleConnectRequest));
}

/** @returns Whether Google was told, too. */
export async function disconnectServer(): Promise<boolean> {
    const { isRevoked } = await callFunction<GoogleDisconnectAnswer>('google-disconnect', 'POST', {});
    setState({ googlePhotos: 'disconnected', googleAlbums: 'disconnected' });
    return isRevoked;
}

/** Turns the end of the access to Google into a message for the user. */
async function callGoogle<T>(name: string, body: object): Promise<T> {
    try {
        return await callFunction<T>(name, 'POST', body);
    } catch (error) {
        if (!(error instanceof ServerRefusedError) || error.code !== 'google-not-connected') throw error;
        setState({ googlePhotos: 'disconnected', googleAlbums: 'disconnected' });
        throw new SourceUserError('Your Google sign-in has expired. Retry to sign in again.');
    }
}

export const createServerSession = (): Promise<PickerSession> => callGoogle('google-session', {});

// ─── Imports ─────────────────────────────────────────────────────────

/** Adds photos to the open album. Leaves alone what it has already, which may be selected right now. */
function addToOpenAlbum(photos: PoolImage[]): void {
    const images = findNewImages(getAlbum()?.imagePool ?? [], photos);
    if (images.length > 0) useAlbumStore.getState().addToPool(images);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits, but only until the user comes back to the app, for example from the picker. */
const waitOrReturn = (ms: number) => new Promise<void>((resolve) => {
    const finish = () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', onChange);
        window.removeEventListener('focus', finish);
        resolve();
    };
    const onChange = () => {
        if (document.visibilityState === 'visible') finish();
    };
    const timer = setTimeout(finish, ms);
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('focus', finish);
});

/** Tells which photos are missing. `settlePendingPhotos` tells about those that are here in a small size. */
async function reportFailed(sessionId: string, failedFilenames: string[]): Promise<void> {
    const small = new Set((await findUnfinished(sessionId)).map(({ filename }) => filename));
    const missing = failedFilenames.filter((filename) => !small.has(filename));
    if (missing.length === 0) return;
    addNotice(`${missing.length === 1 ? '1 photo' : `${missing.length} photos`} could not be imported from Google Photos: ${nameList(missing)}. `
        + 'Pick them again to retry.');
}

/**
 * Adds small versions of the picked photos to the open album, straight from Google. Photos that the
 * album has already are left to the import, which knows whether they have changed.
 * Never rejects: whatever is missing here comes with the import.
 */
async function showPicked(ownerId: string, { sessionId, albumId, pickingCheckMs }: PendingImport, signal: AbortSignal): Promise<void> {
    const isInPool = (sourceImageId: string) => {
        const key = photoKey({ sourceId: GOOGLE_PHOTOS_SOURCE_ID, sourceImageId });
        return !!getAlbum()?.imagePool.some((image) => photoKey(image) === key);
    };
    const isCurrent = () => !signal.aborted && getState().account?.id === ownerId && getAlbum()?.id === albumId;
    const added: PoolImage[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
        clearTimeout(timer);
        timer = undefined;
        const images = added.splice(0).filter(({ sourceImageId }) => !isInPool(sourceImageId));
        if (images.length > 0 && isCurrent()) useAlbumStore.getState().addToPool(images);
    };
    try {
        let answer: GooglePickedAnswer | undefined;
        while (isCurrent()) {
            try {
                answer = await callFunction<GooglePickedAnswer>('google-picked', 'POST', { sessionId } satisfies GooglePickedRequest);
            } catch (error) {
                // For example, the phone has just come back from the picker.
                if (!(error instanceof ServerUnavailableError)) throw error;
            }
            if (answer && answer.status !== 'picking') break;
            await waitOrReturn(pickingCheckMs);
        }
        if (answer?.status !== 'picked') return;

        const { token, photos } = answer;
        // Oldest first, like the list they appear in.
        const queue = photos.filter(({ id }) => !isInPool(id))
            .sort((a, b) => (a.createdAt ?? Number.MAX_VALUE) - (b.createdAt ?? Number.MAX_VALUE));
        const work = async () => {
            for (let photo = queue.shift(); photo && isCurrent(); photo = queue.shift()) {
                try {
                    // `no` leaves out the play button.
                    const response = await fetch(`${photo.baseUrl}=w${PREVIEW_MAX_DIMENSION}-h${PREVIEW_MAX_DIMENSION}${photo.video ? '-no' : ''}`, {
                        headers: { Authorization: `Bearer ${token}` }, signal,
                    });
                    if (!response.ok) throw new Error(`Google answered ${response.status}`);
                    added.push(await addPendingPhoto(ownerId, sessionId, photo, await response.blob()));
                    timer ??= setTimeout(flush, ADD_TOGETHER_MS);
                } catch (error) {
                    if (!signal.aborted) console.warn('A small version did not come from Google:', error);
                }
            }
        };
        await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, work));
    } catch (error) {
        console.warn('The photos will come with the import:', error);
    } finally {
        flush();
    }
}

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
    const stopping = new AbortController();
    let showing: Promise<void> | undefined;
    /** Small versions that arrive after the originals would stay pending forever. */
    const stopShowing = async () => {
        stopping.abort();
        await showing;
    };
    try {
        await followProgress(ownerId, pending, () => {
            showing ??= showPicked(ownerId, pending, stopping.signal);
        }, stopShowing);
    } finally {
        await stopShowing();
        await settlePendingPhotos();
    }
}

async function followProgress(ownerId: string, pending: PendingImport, startShowing: () => void, stopShowing: () => Promise<void>): Promise<void> {
    const { sessionId, albumId } = pending;
    const isOver = () => endPending(ownerId, sessionId);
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
        if (answer.status !== 'done') startShowing();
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
        if (status === 'done') await stopShowing();
        await noteOriginals(sessionId, photos);
        // It ended while the app was closed. Syncing gets the album, which may have been edited elsewhere since.
        if (isFirstAnswer && status === 'done' && isInAlbum) {
            await reportFailed(sessionId, failedFilenames);
            await isOver();
            return;
        }
        isFirstAnswer = false;
        const finished = photos.filter(({ sourceImageId }) => !addedIds.has(sourceImageId));
        finished.forEach(({ sourceImageId }) => addedIds.add(sourceImageId));
        // Before adding, so that pending photos keep their place in the image pool.
        if (finished.length > 0) await settlePendingPhotos();
        if (getAlbum()?.id !== albumId) return;
        addToOpenAlbum(finished.map(toPoolImage));
        publishProgress(sessionId, { doneCount: photos.length + failedFilenames.length, totalCount });
        if (status === 'done') {
            // All at once, so that one undo takes it back.
            await updatePlacedPhotos(albumId, 'Google Photos', photos.map(toPoolImage));
            const album = getAlbum();
            // Before syncing gets the server's version, which has the photos as well.
            if (album?.id === albumId) await immediatelyFlushSave(album);
            await reportFailed(sessionId, failedFilenames);
            await isOver();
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

/**
 * Asks once how far the import for an album is that is not open. The server adds the photos to its own
 * version, but the version here may wait for originals before it can be synced.
 */
async function checkClosedImport(ownerId: string, { sessionId, albumId, isSettled }: PendingImport): Promise<void> {
    if (isSettled || followed.has(sessionId) || (await findUnfinished(sessionId)).length === 0) return;
    const answer = await callGoogle<GoogleImportAnswer>('google-import', { sessionId, albumId } satisfies GoogleImportRequest);
    if (answer.status === 'picking') return;
    if (answer.status !== 'expired') {
        await noteOriginals(sessionId, answer.photos);
        if (answer.status !== 'done') return;
        await reportFailed(sessionId, answer.failedFilenames);
        if (!answer.isInAlbum) {
            await changePending(ownerId, (all) => all.map((item) => (item.sessionId === sessionId ? { ...item, isSettled: true } : item)));
            return;
        }
    }
    await endPending(ownerId, sessionId);
}

/** Continues imports for the open album that this tab does not follow yet. Never rejects. */
export async function resumeGoogleImports(): Promise<void> {
    const { account } = getState();
    if (!account) return;
    try {
        for (const item of await readPending(account.id)) {
            if (item.albumId === getAlbum()?.id) continue;
            await checkClosedImport(account.id, item).catch((error) => console.warn('An import was not checked:', error));
        }
        await settlePendingPhotos();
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
