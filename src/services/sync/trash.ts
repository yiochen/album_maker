/**
 * Deleted albums. The trash on the server is shared by all devices of an account. This device keeps
 * those that are not on the server, and those whose deletion it could not send yet.
 */
import { albumSyncDB, trashDB } from '../../db';
import type { TrashRecord } from '../../db';
import { useSyncStore } from '../../states/syncStore';
import type { Album } from '../../types';
import { TRASH_DAYS } from '../../types/server';
import { collectAssetIds } from '../../utils/albumAssets';
import { toConflictCopy } from '../storage';
import { noteMaybeUnused } from './assetCleanup';
import * as api from './serverApi';
import { announceStoredAlbums, syncAfresh, withSyncLock } from './syncService';

export const TRASH_MS = TRASH_DAYS * 24 * 60 * 60_000;

export interface TrashedAlbum {
    id: string;
    name: string;
    deletedAt: number;
    /** The server does not have it. */
    isOnlyHere: boolean;
}

export interface TrashList {
    albums: TrashedAlbum[];
    /** `unavailable`: the trash on the server could not be read, so some albums may be missing. */
    server: 'loading' | 'ready' | 'unavailable';
}

const isPending = async (id: string) => !!(await albumSyncDB.get(id))?.isDeleted;

async function listWithLocal(remote: api.RemoteTrashedAlbum[]): Promise<TrashedAlbum[]> {
    const albums = new Map(remote.map((album) => [album.id, { ...album, isOnlyHere: false }]));
    for (const { id, name, deletedAt } of await trashDB.getAll()) {
        albums.set(id, { id, name, deletedAt, isOnlyHere: !await isPending(id) });
    }
    return [...albums.values()].sort((a, b) => b.deletedAt - a.deletedAt);
}

/** @param onProgress Gets what is on this device, because the server can take long to answer. */
export async function listTrash(onProgress: (list: TrashList) => void): Promise<TrashList> {
    if (!useSyncStore.getState().account?.isEnabled) return { albums: await listWithLocal([]), server: 'ready' };
    if (!navigator.onLine) return { albums: await listWithLocal([]), server: 'unavailable' };
    onProgress({ albums: await listWithLocal([]), server: 'loading' });
    try {
        return { albums: await listWithLocal(await api.listTrash()), server: 'ready' };
    } catch (error) {
        console.warn('The trash on the server can not be read:', error);
        return { albums: await listWithLocal([]), server: 'unavailable' };
    }
}

/** False if the album is not in the trash any more. */
export async function restoreFromTrash(id: string): Promise<boolean> {
    // Not while a sync sends the deletion.
    const isRestored = await withSyncLock(() => trashDB.restore(id, toConflictCopy)) || await api.restoreAlbum(id);
    await syncAfresh();
    await announceStoredAlbums();
    return isRestored;
}

const collectTrashedAssets = (records: TrashRecord[]): string[] => records.flatMap(({ id, data }) => {
    try {
        return [...collectAssetIds(JSON.parse(data) as Album)];
    } catch (error) {
        console.error(`The photos of album ${id} are not known:`, error);
        return [];
    }
});

async function removeLocal(records: TrashRecord[]): Promise<void> {
    await noteMaybeUnused(collectTrashedAssets(records));
    await trashDB.remove(records.map(({ id }) => id));
}

/** Deletes albums in the trash for good, on all devices. */
export async function deleteForever(ids: string[]): Promise<void> {
    if ((await Promise.all(ids.map(isPending))).includes(true)) await syncAfresh();
    const records: TrashRecord[] = [];
    const serverIds: string[] = [];
    for (const id of ids) {
        if (await isPending(id)) throw new api.ServerUnavailableError('The server does not know about the deletion yet');
        const record = await trashDB.get(id);
        if (record) records.push(record);
        else serverIds.push(id);
    }
    if (serverIds.length > 0) await api.purgeAlbums(serverIds);
    await removeLocal(records);
}

/** Deletes an account's albums in the trash of this device for good, except for deletions that the server does not know about. */
export async function clearLocalTrash(ownerId: string): Promise<void> {
    const records: TrashRecord[] = [];
    for (const record of await trashDB.getAll()) {
        if (record.sync?.ownerId === ownerId && !await isPending(record.id)) records.push(record);
    }
    await removeLocal(records);
}

/** Deletes albums for good that have been in the trash of this device for too long. The server does the same with its own. */
export async function removeExpiredTrash(): Promise<void> {
    const expired: TrashRecord[] = [];
    for (const record of await trashDB.getAll()) {
        if (record.deletedAt < Date.now() - TRASH_MS && !await isPending(record.id)) expired.push(record);
    }
    if (expired.length > 0) await removeLocal(expired);
}
