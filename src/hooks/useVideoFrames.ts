import { useCallback, useEffect, useRef, useState } from 'react';
import { saveVideoFrame } from '../services/imageUploadService';
import { callFunction } from '../services/sync/assetApi';
import { noteMaybeUnused } from '../services/sync/assetCleanup';
import { closeFlipBook, fillFlipBook, frameTime, takeFrame, type FlipBook, type FrameLook } from '../services/videoFrames';
import { useAlbumStore } from '../states/albumStore';
import { useAccount } from '../states/syncStore';
import { isImageElement, type ImagePageElement, type VideoFrame } from '../types';
import type { VideoUrlsAnswer, VideoUrlsRequest } from '../types/server';

const CHECK_MS = 3000;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
    }, { once: true });
});

const getVideoUrls = (id: string) => callFunction<VideoUrlsAnswer>('video-urls', 'POST', { id } satisfies VideoUrlsRequest);

export type VideoState =
    | { status: 'loading' | 'signed-out' | 'copying' | 'missing' | 'offline' }
    /** `isSmall`: this is not the full version, so frames have to come from another one. */
    | { status: 'open'; url: string; isSmall: boolean };

/** Asks until there is a version of the video that frames can be looked for in. */
async function openForLooking(id: string, signal: AbortSignal, onWait: (status: 'copying' | 'offline') => void): Promise<VideoState> {
    for (;;) {
        try {
            const { status, smallUrl, fullUrl } = await getVideoUrls(id);
            if (status === 'missing') return { status };
            if (smallUrl) {
                // All of it, so that looking for a frame never waits for the network.
                const response = await fetch(smallUrl, { signal });
                if (!response.ok) throw new Error(`The storage answered ${response.status}`);
                return { status: 'open', url: URL.createObjectURL(await response.blob()), isSmall: true };
            }
            if (fullUrl) return { status: 'open', url: fullUrl, isSmall: false };
            onWait('copying');
        } catch (error) {
            signal.throwIfAborted();
            console.warn('The video was not opened:', error);
            onWait('offline');
        }
        await wait(CHECK_MS, signal);
    }
}

/** Puts a frame in the place of the picture that an element shows. One undo step. The crop stays. */
async function showFrame(elementId: string, video: VideoFrame, frame: Blob): Promise<void> {
    const find = () => {
        for (const { id: spreadId, elements } of useAlbumStore.getState().album?.spreads ?? []) {
            const element = elements.find(({ id }) => id === elementId);
            if (element && isImageElement(element) && element.content.video?.id === video.id) return { spreadId, element };
        }
        throw new Error('The picture is not on the page any more');
    };
    const { element: { content: { sourceImageId } } } = find();
    const { assetId, width, height } = await saveVideoFrame(frame, sourceImageId);
    // Again, because saving takes a moment.
    const { spreadId, element } = find();
    useAlbumStore.getState().updateElement(spreadId, elementId, {
        content: { ...element.content, assetId, originalWidth: width, originalHeight: height, originalAspectRatio: width / height, video },
    });
    // It stays as long as the album or the undo history has it.
    await noteMaybeUnused([assetId]);
}

/** Everything that choosing another frame for a picture needs, except for the interface. */
export function useVideoFrames(element: ImagePageElement, video: VideoFrame) {
    const { id: videoId, fps } = video;
    const accountId = useAccount()?.id;
    const [state, setState] = useState<VideoState>({ status: 'loading' });
    const flipBook = useRef<FlipBook>({ pictures: [], reach: 0 });
    const closing = useRef<AbortController>(undefined);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        closing.current = controller;
        if (!accountId) return;
        const book: FlipBook = { pictures: [], reach: 0 };
        flipBook.current = book;
        let url: string | undefined;
        openForLooking(videoId, signal, (status) => setState({ status })).then(async (opened) => {
            if (opened.status === 'open' && opened.isSmall) url = opened.url;
            if (signal.aborted) {
                if (url) URL.revokeObjectURL(url);
                return;
            }
            setState(opened);
            // Without the pictures, dragging still works, but it is slow.
            if (opened.status === 'open') await fillFlipBook(opened.url, book, signal);
        }).catch((error) => {
            if (!signal.aborted) console.warn('There are no small pictures of the video:', error);
        });
        return () => {
            controller.abort();
            closeFlipBook(book);
            if (url) URL.revokeObjectURL(url);
        };
    }, [accountId, videoId]);

    /** @param look The frame as the small version shows it. Null if frames are looked for in the full one. */
    const choose = useCallback(async (frame: number, rate: number, look: FrameLook | null, onWait: () => void): Promise<void> => {
        const { signal } = closing.current!;
        let fullUrl: string | null = null;
        while (!fullUrl) {
            // Asked for again, because the addresses stop working after an hour.
            const answer = await getVideoUrls(videoId);
            signal.throwIfAborted();
            if (answer.status === 'missing') throw new Error('The full video is not on the server');
            fullUrl = answer.fullUrl;
            if (fullUrl) break;
            onWait();
            await wait(CHECK_MS, signal);
        }
        const picture = await takeFrame(fullUrl, frame, rate, look, signal);
        signal.throwIfAborted();
        await showFrame(element.id, { id: videoId, ...(fps && { fps }), time: frameTime(frame, rate) }, picture);
    }, [element.id, fps, videoId]);

    const shown: VideoState = accountId ? state : { status: 'signed-out' };
    return { state: shown, flipBook, choose };
}
