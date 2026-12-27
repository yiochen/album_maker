/**
 * Takes frames out of videos, for `VideoFramePicker`.
 *
 * Browsers need long to jump to a place in a video, too long for dragging. Playing is quick, so a video
 * is played once at high speed to collect small pictures, the flip book. These can be shown at once.
 */

const VIDEO_TIMEOUT_MS = 60_000;
/** Pictures of a flip book. They are not compressed in memory. */
const MAX_PICTURES = 120;
const PICTURE_MAX_DIMENSION = 360;
/** How long playing should take, if the browser can play that fast. */
const FLIP_BOOK_MS = 4000;
const MAX_PLAYBACK_RATE = 16;
/** Pictures are compared at this size, so that compression does not matter. */
const COMPARE_SIZE = 32;
/** How many frames to look around in the full version, because the small one can be some frames off. */
const SEARCHED_NEIGHBORS = 3;
const FRAME_QUALITY = 0.95;

/** The middle of a frame, so that rounding never leads to its neighbor. */
export const frameTime = (frame: number, fps: number): number => (frame + 0.5) / fps;

function once(video: HTMLVideoElement, event: string, signal: AbortSignal, start: () => void, timeoutMs = VIDEO_TIMEOUT_MS): Promise<void> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const finish = (error?: unknown) => {
            clearTimeout(timer);
            video.removeEventListener(event, onEvent);
            video.removeEventListener('error', onError);
            signal.removeEventListener('abort', onAbort);
            if (error) reject(error);
            else resolve();
        };
        const onEvent = () => finish();
        const onError = () => finish(new Error(`This browser can't play the video: ${video.error?.message || video.error?.code}`));
        const onAbort = () => finish(signal.reason);
        const timer = setTimeout(() => finish(new Error(`The video did not answer in time (${event})`)), timeoutMs);
        video.addEventListener(event, onEvent);
        video.addEventListener('error', onError);
        signal.addEventListener('abort', onAbort);
        start();
    });
}

/** Phones can only have a few videos open. */
function closeVideo(video: HTMLVideoElement): void {
    video.removeAttribute('src');
    video.load();
}

async function withVideo<T>(url: string, signal: AbortSignal, work: (video: HTMLVideoElement) => Promise<T>): Promise<T> {
    const video = document.createElement('video');
    // Without this, the browser does not give out the pixels.
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    try {
        await once(video, 'loadeddata', signal, () => {
            video.src = url;
            video.load();
        });
        return await work(video);
    } finally {
        closeVideo(video);
    }
}

export interface FlipBook {
    pictures: { seconds: number; bitmap: ImageBitmap }[];
    /** How far a picture can be from a moment and still stand in for it. */
    reach: number;
}

/** Fills `book` while it plays the video, so that it can be used from the start. */
export async function fillFlipBook(url: string, book: FlipBook, signal: AbortSignal): Promise<void> {
    await withVideo(url, signal, async (video) => {
        const { duration, videoWidth, videoHeight } = video;
        const scale = Math.min(1, PICTURE_MAX_DIMENSION / Math.max(videoWidth, videoHeight));
        const size = { resizeWidth: Math.round(videoWidth * scale), resizeHeight: Math.round(videoHeight * scale) };
        const interval = duration / MAX_PICTURES;
        book.reach = Math.max(1, interval * 4);
        let nextSeconds = 0;
        const onFrame = (_now: number, { mediaTime }: VideoFrameCallbackMetadata) => {
            if (signal.aborted) return;
            if (mediaTime >= nextSeconds) {
                nextSeconds = mediaTime + interval;
                createImageBitmap(video, size).then((bitmap) => {
                    if (signal.aborted) bitmap.close();
                    else book.pictures.push({ seconds: mediaTime, bitmap });
                }).catch((error) => console.warn('A picture of the video is missing:', error));
            }
            video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
        video.playbackRate = Math.min(MAX_PLAYBACK_RATE, Math.max(1, duration * 1000 / FLIP_BOOK_MS));
        const timeoutMs = VIDEO_TIMEOUT_MS + duration * 1000 / video.playbackRate * 2;
        await new Promise<void>((resolve, reject) => {
            once(video, 'ended', signal, () => void video.play().catch(reject), timeoutMs).then(resolve, reject);
        });
    });
}

export const closeFlipBook = (book: FlipBook): void => book.pictures.splice(0).forEach(({ bitmap }) => bitmap.close());

/** The picture closest to a moment, if there is one near enough. */
export function findPicture({ pictures, reach }: FlipBook, seconds: number): ImageBitmap | null {
    let closest: FlipBook['pictures'][number] | undefined;
    for (const picture of pictures) {
        if (!closest || Math.abs(picture.seconds - seconds) < Math.abs(closest.seconds - seconds)) closest = picture;
    }
    return closest && Math.abs(closest.seconds - seconds) <= reach ? closest.bitmap : null;
}

/** What a frame looks like, for `takeFrame`. */
export type FrameLook = Uint8ClampedArray;

export function readLook(source: CanvasImageSource): FrameLook {
    const canvas = new OffscreenCanvas(COMPARE_SIZE, COMPARE_SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, COMPARE_SIZE, COMPARE_SIZE);
    return context.getImageData(0, 0, COMPARE_SIZE, COMPARE_SIZE).data;
}

const compareLooks = (a: FrameLook, b: FrameLook): number => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0);

/**
 * Takes a frame in full size, as a JPEG. With `look`, the frame as it is in the small version, takes a
 * neighbor instead if that one looks more like it.
 */
export async function takeFrame(url: string, frame: number, fps: number, look: FrameLook | null, signal: AbortSignal): Promise<Blob> {
    return withVideo(url, signal, async (video) => {
        const goTo = (offset: number) => once(video, 'seeked', signal, () => {
            video.currentTime = Math.min(frameTime(Math.max(frame + offset, 0), fps), video.duration);
        });
        await goTo(0);
        if (look) {
            const differenceHere = compareLooks(look, readLook(video));
            let bestOffset = 0;
            let bestDifference = differenceHere;
            for (let offset = -SEARCHED_NEIGHBORS; offset <= SEARCHED_NEIGHBORS; offset++) {
                if (offset === 0 || frame + offset < 0) continue;
                await goTo(offset);
                const difference = compareLooks(look, readLook(video));
                // Where hardly anything moves, all are alike.
                if (difference < bestDifference && difference < differenceHere * 0.9) {
                    bestDifference = difference;
                    bestOffset = offset;
                }
            }
            await goTo(bestOffset);
        }
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')!.drawImage(video, 0, 0);
        return new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The frame could not be saved'))), 'image/jpeg', FRAME_QUALITY);
        });
    });
}
