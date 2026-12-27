import { create } from 'zustand';

const RELOADED_KEY = 'album-maker-reloaded-for-update';
/** A site that is still too old this soon after reloading has no newer version. */
const RELOAD_WORKED_MS = 5 * 60_000;

interface UpdateState {
    /** An album that this version of the app is too old for. Null once the user has dismissed it. */
    newerAlbumName: string | null;
    /** Whether reloading has just been tried, and did not help. */
    hasReloaded: boolean;
}

export const useUpdateStore = create<UpdateState>(() => ({ newerAlbumName: null, hasReloaded: false }));

const reported = new Set<string>();

/**
 * Tells the user to reload, because an album was saved by a newer version of the app.
 * @param isAsked The user has just tried to open it. Otherwise each album is only mentioned once,
 * since syncing finds it again every minute.
 */
export function reportNewerAlbum(albumName: string, isAsked: boolean): void {
    if (!isAsked && reported.has(albumName)) return;
    reported.add(albumName);
    const reloadedAt = Number(sessionStorage.getItem(RELOADED_KEY));
    useUpdateStore.setState({ newerAlbumName: albumName, hasReloaded: Date.now() - reloadedAt < RELOAD_WORKED_MS });
}

export const dismissNewerAlbum = () => useUpdateStore.setState({ newerAlbumName: null });

export function reloadForUpdate(): void {
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    window.location.reload();
}
