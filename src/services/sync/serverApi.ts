/** Calls to the database functions and tables of `supabase/migrations`. */
import type { PostgrestError } from '@supabase/supabase-js';
import type { AlbumImport } from '../../types/server';
import { getSupabase } from './supabaseClient';

/** The server can't be reached or is busy. Trying again later can help, unlike for other errors. */
export class ServerUnavailableError extends Error {}

export interface RemoteAlbumInfo {
    id: string;
    rev: number;
    isDeleted: boolean;
}

export interface RemoteAlbum {
    rev: number;
    /** The client-made version it was saved as. */
    version: string | null;
    isDeleted: boolean;
    updatedAt: number;
    data: unknown;
    /** What imports on the server have added. Only known after `fetchAlbum`. */
    imported?: AlbumImport | null;
}

export interface RemoteTrashedAlbum {
    id: string;
    name: string;
    deletedAt: number;
}

const LIST_PAGE_SIZE = 500;

/** Returns the data of an answer from the database, or throws. */
export function check<T>({ data, error, status }: { data: T | null; error: PostgrestError | null; status: number }): T {
    if (error) {
        // 401 means that the session could not be renewed yet, for example right after waking up.
        const isTemporary = status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
        throw isTemporary
            ? new ServerUnavailableError(error.message)
            : new Error(`Server error ${status}: ${error.message}`);
    }
    return data as T;
}

/** Whether the signed-in account is on the allow-list. */
export async function isAccountEnabled(): Promise<boolean> {
    const supabase = await getSupabase();
    return check(await supabase.rpc('is_allowed')) === true;
}

/** All albums of the account, including deleted ones. */
export async function listAlbums(): Promise<RemoteAlbumInfo[]> {
    const supabase = await getSupabase();
    const albums: RemoteAlbumInfo[] = [];
    for (;;) {
        const rows: { id: string; rev: number; deleted_at: string | null }[] = check(
            await supabase.from('albums').select('id, rev, deleted_at').order('id')
                .range(albums.length, albums.length + LIST_PAGE_SIZE - 1),
        );
        albums.push(...rows.map((row) => ({ id: row.id, rev: row.rev, isDeleted: row.deleted_at !== null })));
        if (rows.length < LIST_PAGE_SIZE) return albums;
    }
}

interface AlbumRow {
    rev: number;
    save_id: string | null;
    deleted_at: string | null;
    updated_at: string;
    data: unknown;
    imported?: AlbumImport | null;
}

const toRemoteAlbum = (row: AlbumRow): RemoteAlbum => ({
    rev: row.rev,
    version: row.save_id,
    isDeleted: row.deleted_at !== null,
    updatedAt: Date.parse(row.updated_at),
    data: row.data,
    imported: row.imported,
});

export async function fetchAlbum(id: string): Promise<RemoteAlbum | null> {
    const supabase = await getSupabase();
    const rows: AlbumRow[] = check(
        await supabase.from('albums').select('rev, save_id, deleted_at, updated_at, data, imported').eq('id', id),
    );
    return rows.length > 0 ? toRemoteAlbum(rows[0]) : null;
}

/** Saves an album based on revision `expectedRev`. `isSaved` is false if the server has another version by now. */
export async function saveAlbum(
    id: string,
    data: unknown,
    expectedRev: number,
    version: string,
): Promise<{ isSaved: boolean; current: RemoteAlbum }> {
    const supabase = await getSupabase();
    const [row]: (AlbumRow & { saved: boolean })[] = check(await supabase.rpc('save_album', {
        p_id: id, p_data: data, p_expected_rev: expectedRev, p_save_id: version,
    }));
    return { isSaved: row.saved, current: toRemoteAlbum(row) };
}

/** Deletes an album at revision `expectedRev`. `isDeleted` is false if the server has another version by now. */
export async function deleteAlbum(
    id: string,
    expectedRev: number,
): Promise<{ isDeleted: boolean; rev: number; version: string | null }> {
    const supabase = await getSupabase();
    const [row]: { deleted: boolean; rev: number; save_id: string | null }[] = check(
        await supabase.rpc('delete_album', { p_id: id, p_expected_rev: expectedRev }),
    );
    return { isDeleted: row.deleted, rev: row.rev, version: row.save_id };
}

// ─── Trash ───────────────────────────────────────────────────────────

/** Albums in the trash of the account, latest deletion first. */
export async function listTrash(): Promise<RemoteTrashedAlbum[]> {
    const supabase = await getSupabase();
    const rows: { id: string; name: string; deleted_at: string }[] = check(
        await supabase.from('albums').select('id, name, deleted_at')
            .not('deleted_at', 'is', null).is('purged_at', null).order('deleted_at', { ascending: false }),
    );
    return rows.map(({ id, name, deleted_at }) => ({ id, name, deletedAt: Date.parse(deleted_at) }));
}

/** False if the album is not in the trash any more. */
export async function restoreAlbum(id: string): Promise<boolean> {
    const supabase = await getSupabase();
    return check(await supabase.rpc('restore_album', { p_id: id })) === true;
}

/** Deletes albums in the trash for good. */
export async function purgeAlbums(ids: string[]): Promise<void> {
    const supabase = await getSupabase();
    check(await supabase.rpc('purge_albums', { p_ids: ids }));
}

// ─── Sharing ─────────────────────────────────────────────────────────

/** Code of an album's share link, or null if it is not shared. */
export async function getShareCode(albumId: string): Promise<string | null> {
    const supabase = await getSupabase();
    const rows: { code: string }[] = check(await supabase.from('album_shares').select('code').eq('album_id', albumId));
    return rows[0]?.code ?? null;
}

/** Shares an album and returns the code of its link. Null if the server does not have the album yet. */
export async function shareAlbum(albumId: string): Promise<string | null> {
    const supabase = await getSupabase();
    return check<string | null>(await supabase.rpc('share_album', { p_id: albumId }));
}

/** Makes the link of an album stop working for good. */
export async function unshareAlbum(albumId: string): Promise<void> {
    const supabase = await getSupabase();
    check(await supabase.rpc('unshare_album', { p_id: albumId }));
}

// ─── Photos ──────────────────────────────────────────────────────────

/** IDs of all photos that the server has in all sizes. */
export async function listReadyAssetIds(): Promise<Set<string>> {
    const supabase = await getSupabase();
    const ids = new Set<string>();
    for (let last = ''; ;) {
        const rows: { id: string }[] = check(
            await supabase.from('assets').select('id').eq('status', 'ready').gt('id', last).order('id').limit(LIST_PAGE_SIZE),
        );
        rows.forEach(({ id }) => ids.add(id));
        if (rows.length < LIST_PAGE_SIZE) return ids;
        last = rows[rows.length - 1].id;
    }
}

/** What the photos on the server take up, with their smaller versions. */
export async function getStorageUsage(): Promise<{ bytes: number; photoCount: number }> {
    const supabase = await getSupabase();
    const [row]: { bytes: number; photo_count: number }[] = check(await supabase.rpc('storage_usage'));
    return { bytes: row.bytes, photoCount: row.photo_count };
}
