import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServerError, SharedAlbum, SharedAlbumRequest } from '../types/server';

/** URLs are not used in their last minute, so that a download can still start. */
const EXPIRY_MARGIN_MS = 60_000;
/** Coming back to the page looks for changes, but not more often than this. */
const REFRESH_MS = 10_000;

/** `gone`: the link never worked, or sharing was stopped. */
export type SharedAlbumState =
    | { status: 'loading' | 'gone' | 'failed' }
    | { status: 'ready'; album: SharedAlbum };

async function fetchSharedAlbum(code: string): Promise<SharedAlbum | null> {
    const response = await fetch('/.netlify/functions/share-view', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code } satisfies SharedAlbumRequest),
    });
    const isJson = response.headers.get('Content-Type')?.includes('json');
    if (response.ok && isJson) return await response.json() as SharedAlbum;
    if (response.status === 404 && isJson && (await response.json() as ServerError).code === 'not-found') return null;
    throw new Error(`The server answered ${response.status}`);
}

/** The album behind a share link. Nothing of it is stored on the device. */
export const useSharedAlbum = (code: string) => {
    const [state, setState] = useState<SharedAlbumState>({ status: 'loading' });
    // Has the latest URLs, while `state` only changes with the album, so that pages are not drawn again.
    const latestRef = useRef<SharedAlbum | null>(null);
    const loadingRef = useRef<Promise<void> | null>(null);
    const loadedAtRef = useRef(0);

    const load = useCallback(() => {
        loadingRef.current ??= fetchSharedAlbum(code).then((album) => {
            loadedAtRef.current = Date.now();
            const previous = latestRef.current;
            latestRef.current = album;
            if (!album) setState({ status: 'gone' });
            else if (previous?.rev !== album.rev || Object.keys(previous.photoUrls).length !== Object.keys(album.photoUrls).length) {
                setState({ status: 'ready', album });
            }
        }, (error) => {
            console.error('The album could not be loaded:', error);
            // What is on the screen is still worth looking at.
            if (!latestRef.current) setState({ status: 'failed' });
        }).finally(() => {
            loadingRef.current = null;
        });
        return loadingRef.current;
    }, [code]);

    useEffect(() => {
        void load();
        const refresh = () => {
            if (document.visibilityState === 'visible' && Date.now() - loadedAtRef.current > REFRESH_MS) void load();
        };
        document.addEventListener('visibilitychange', refresh);
        return () => document.removeEventListener('visibilitychange', refresh);
    }, [load]);

    /** Bytes of a photo, or null if the server does not have it. */
    const loadPhoto = useCallback(async (assetId: string): Promise<Blob | null> => {
        if (latestRef.current && latestRef.current.expiresAt - EXPIRY_MARGIN_MS < Date.now()) await load();
        const url = latestRef.current?.photoUrls[assetId];
        if (!url) return null;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`The storage answered ${response.status}`);
        return response.blob();
    }, [load]);

    const retry = useCallback(() => {
        setState({ status: 'loading' });
        void load();
    }, [load]);

    return { state, loadPhoto, retry };
};
