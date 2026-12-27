/**
 * Moves albums between IndexedDB and the server. IndexedDB is the working copy: the editor only ever
 * waits for that, and this catches up in the background.
 *
 * Every album has a server revision it is based on. If the server has moved on when local changes
 * are sent, the local version is kept as a conflict copy and the server's version takes its place.
 * Imports on the server are an exception: their photos are added to the local version.
 */
import { albumSyncDB, hasUnsyncedChanges } from '../../db';
import type { AlbumSyncRecord } from '../../db';
import type { Album, PoolImage } from '../../types';
import { addImportedPhotos } from '../../utils/importedPhotos';
import { NewerAlbumError, parseAlbumDocument, toConflictCopy } from '../storage';
import { isImportFollowed } from './followedImports';
import * as api from './serverApi';
import type { RemoteAlbum } from './serverApi';

/** An answer that got lost can make the first attempts start from an outdated revision. */
const MAX_ATTEMPTS = 3;

export interface SyncResult {
    /** Names of the albums that were created to keep local changes. */
    conflictCopies: string[];
    /** IDs of albums that failed for a reason that waiting does not fix. The others are synced. */
    failedAlbumIds: string[];
    /** Names of those that failed because this version of the app is too old for them. */
    newerAlbumNames: string[];
}

async function toStoredDocument(remote: RemoteAlbum): Promise<{ name: string; data: string }> {
    const album = await parseAlbumDocument(remote.data);
    return { name: album.name, data: JSON.stringify(album) };
}

/** The database orders keys in its own way, and opening an album can change its date. */
const toComparable = (album: unknown): string => JSON.stringify(album, (key, value: unknown) => {
    if (key === 'updatedAt') return undefined;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
});

const isSameAlbum = async (local: unknown, remote: unknown): Promise<boolean> => (
    toComparable(await parseAlbumDocument(local)) === toComparable(await parseAlbumDocument(remote))
);

/** The photos that the server has added, if nothing else has changed the album since the revision this device knows. */
function findImportedPhotos({ rev, isDeleted, imported }: RemoteAlbum, sync: AlbumSyncRecord): PoolImage[] | null {
    if (isDeleted || imported?.rev !== rev) return null;
    const isKnown = imported.baseRev <= sync.rev
        // The server has what this device sent before, and only the answer got lost.
        || (imported.baseSaveId !== null && sync.unconfirmedVersions.includes(imported.baseSaveId));
    return isKnown ? imported.photos : null;
}

const addToDocument = (data: string, photos: PoolImage[]): string | null => {
    const album = addImportedPhotos(JSON.parse(data) as Album, photos);
    return album && JSON.stringify(album);
};

/** Returns the name of the conflict copy, if it took one. */
async function pushChanges(ownerId: string, albumId: string): Promise<string | null> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const save = await albumSyncDB.startSave(albumId);
        if (!save) return null;
        const { sync, data } = save;
        const { isSaved, current } = await api.saveAlbum(albumId, JSON.parse(data), sync.rev, sync.localVersion);
        if (isSaved) {
            await albumSyncDB.confirmSave(albumId, current.rev, sync.localVersion);
            return null;
        }
        // The server has what this device sent before, and only the answer got lost.
        if (!current.isDeleted && current.version && sync.unconfirmedVersions.includes(current.version)) {
            await albumSyncDB.confirmSave(albumId, current.rev, current.version);
            continue;
        }
        // The first upload of an album that the server already has just like this.
        if (sync.rev === 0 && !current.isDeleted && await isSameAlbum(JSON.parse(data), current.data)) {
            await albumSyncDB.confirmSave(albumId, current.rev, sync.localVersion);
            return null;
        }
        const latest = current.isDeleted ? null : await api.fetchAlbum(albumId);
        const photos = latest && findImportedPhotos(latest, sync);
        if (photos) {
            // This tab is about to add them by itself. The next sync goes on from there.
            if (isImportFollowed(albumId)) return null;
            await albumSyncDB.rebase(albumId, latest.rev, (document) => addToDocument(document, photos));
            continue;
        }
        const remote = current.isDeleted
            ? null
            : { ...await toStoredDocument(current), rev: current.rev, lastModified: current.updatedAt };
        return albumSyncDB.splitConflict(ownerId, albumId, toConflictCopy, remote);
    }
    throw new Error(`Album ${albumId} could not be saved in ${MAX_ATTEMPTS} attempts`);
}

/**
 * Sends changes that the server lacks before the deletion, so that the album in the trash has them.
 * @returns False if another device has changed the album too.
 */
async function pushLastChanges(albumId: string): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const deletion = await albumSyncDB.startDeletion(albumId);
        if (!deletion?.data) return true;
        const { sync, data } = deletion;
        const { isSaved, current } = await api.saveAlbum(albumId, JSON.parse(data), sync.rev, sync.localVersion);
        const isOwnVersion = !current.isDeleted && !!current.version && sync.unconfirmedVersions.includes(current.version);
        if (!isSaved && !isOwnVersion) {
            const latest = await api.fetchAlbum(albumId);
            if (!latest || !findImportedPhotos(latest, sync)) return false;
            await albumSyncDB.setRev(albumId, latest.rev);
            continue;
        }
        await albumSyncDB.confirmSave(albumId, current.rev, isSaved ? sync.localVersion : current.version!);
    }
    throw new Error(`Album ${albumId} could not be saved in ${MAX_ATTEMPTS} attempts`);
}

async function pushDeletion(albumId: string): Promise<void> {
    if (!await pushLastChanges(albumId)) {
        await albumSyncDB.finishDeletion(albumId, toConflictCopy);
        return;
    }
    const sync = await albumSyncDB.get(albumId);
    if (!sync) return;
    const { rev, unconfirmedVersions } = sync;
    let result = await api.deleteAlbum(albumId, rev);
    if (!result.isDeleted && result.version && unconfirmedVersions.includes(result.version)) {
        result = await api.deleteAlbum(albumId, result.rev);
    }
    if (!result.isDeleted) {
        const latest = await api.fetchAlbum(albumId);
        if (latest && findImportedPhotos(latest, sync)) await api.deleteAlbum(albumId, latest.rev);
    }
    // If another device has changed the album since, it comes back with the next pull instead of being lost.
    await albumSyncDB.finishDeletion(albumId);
}

/** Sends local changes, then gets those of other devices. */
export async function syncAlbums(ownerId: string): Promise<SyncResult> {
    const result: SyncResult = { conflictCopies: [], failedAlbumIds: [], newerAlbumNames: [] };

    /** One album that can't be synced must not hold up the others. */
    const attempt = async (albumId: string, run: () => Promise<void>) => {
        try {
            await run();
        } catch (error) {
            if (error instanceof api.ServerUnavailableError) throw error;
            console.error(`Failed to sync album ${albumId}:`, error);
            result.failedAlbumIds.push(albumId);
            if (error instanceof NewerAlbumError) result.newerAlbumNames.push(error.albumName);
        }
    };

    for (const sync of await albumSyncDB.getAll(ownerId)) {
        if (!hasUnsyncedChanges(sync) || (sync.upload === 'photos' && !sync.isDeleted)) continue;
        if (await albumSyncDB.isAwaitingOriginals(sync.albumId)) continue;
        await attempt(sync.albumId, async () => {
            if (sync.isDeleted) {
                await pushDeletion(sync.albumId);
                return;
            }
            const copyName = await pushChanges(ownerId, sync.albumId);
            if (copyName) result.conflictCopies.push(copyName);
        });
    }

    for (const remote of await api.listAlbums()) {
        const sync = await albumSyncDB.get(remote.id);
        if (sync && (sync.rev >= remote.rev || hasUnsyncedChanges(sync))) continue;
        await attempt(remote.id, async () => {
            if (remote.isDeleted) {
                await albumSyncDB.removeDeleted(remote.id);
                return;
            }
            const album = await api.fetchAlbum(remote.id);
            if (!album || album.isDeleted) return; // Deleted just now. The next sync sees that.
            if (sync && isImportFollowed(remote.id) && findImportedPhotos(album, sync)) return;
            await albumSyncDB.replaceWithRemote(ownerId, remote.id, album.rev, await toStoredDocument(album), album.updatedAt);
        });
    }

    // Conflict copies are new albums, which the loop above has not seen.
    if (result.conflictCopies.length > 0) {
        for (const sync of await albumSyncDB.getAll(ownerId)) {
            if (sync.rev > 0 || sync.isDeleted || sync.upload === 'photos' || result.failedAlbumIds.includes(sync.albumId)) continue;
            await attempt(sync.albumId, async () => {
                await pushChanges(ownerId, sync.albumId);
            });
        }
    }
    return result;
}
