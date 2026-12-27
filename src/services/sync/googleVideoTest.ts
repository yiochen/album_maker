/**
 * Finds out what Google sends for videos, and how well this device picks frames from them. Only for
 * the video test on a deploy preview. Nothing is added to an album.
 */
import type { TestVideo, VideoCopyAnswer, VideoListAnswer, VideoVersion } from '../../types/videoTest';
import { callFunction } from './assetApi';

const CHECK_MS = 2000;
const PICKING_TIMEOUT_MS = 15 * 60_000;
/** Background functions are stopped after 15 minutes. */
const COPY_TIMEOUT_MS = 15 * 60_000;
const VIDEO_TIMEOUT_MS = 60_000;
const DEFAULT_FPS = 30;
/** Frames across the whole video that Google's picture is compared with. */
const COMPARED_FRAMES = 12;
const TIMED_STEPS = 10;
/** Pictures are compared at this size, so that compression does not matter. */
const COMPARE_SIZE = 32;
/** Moments at which the frames of both versions are compared, and how many frames to look around. */
const MATCHED_MOMENTS = 6;
const MATCHED_NEIGHBORS = 2;
/** Neighboring frames that differ less than this from each other can't be told apart. In percent. */
const MIN_MOVEMENT = 0.3;
/** Pictures of a flip book, which are not compressed in memory. */
const MAX_PICTURES = 120;
const PICTURE_MAX_DIMENSION = 360;
/** How long playing a video for its flip book should take, if the browser can play that fast. */
const FLIP_BOOK_MS = 4000;
const MAX_PLAYBACK_RATE = 16;
/** Where to look for a frame in the full version, if the two are not in step. */
const SEARCHED_NEIGHBORS = 3;

/** Pictures from all over a video, in order. */
export interface FlipBook { pictures: { seconds: number; bitmap: ImageBitmap }[]; ms: number }
export interface StillResult { url: string; width: number; height: number; ms: number }
export interface CopyResult { url: string; bytes: number; mimeType: string; ms: number }
/** A small version, which this device has got straight from Google. */
export interface SmallResult { url: string; version: VideoVersion; bytes: number; ms: number }
export interface FrameResult {
    width: number;
    height: number;
    duration: number;
    fps: number;
    /** Until the first frame could be shown. */
    openMs: number;
    /** Average time to go to the next frame, and to somewhere else. */
    stepMs: number;
    jumpMs: number;
    firstFrameUrl: string;
    /** Difference between Google's picture and the first frame, 0 to 100. Null without a picture. */
    firstDifference: number | null;
    closestSeconds: number | null;
    closestDifference: number | null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const call = <T>(body: object) => callFunction<T>('google-video-test', 'POST', body);

export async function waitForVideos(sessionId: string): Promise<{ token: string; videos: TestVideo[] }> {
    const deadline = Date.now() + PICKING_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const answer = await call<VideoListAnswer>({ action: 'list', sessionId }).catch((error) => {
            // The connection may break off while the phone shows the picker.
            console.warn('The picker was not checked:', error);
            return null;
        });
        // Browsers slow down pages in the background, which would spoil the times.
        if (answer?.status === 'picked' && document.visibilityState === 'visible') return answer;
        await wait(CHECK_MS);
    }
    throw new Error('No videos were picked');
}

/** Google's own picture of a video, as large as it gets and without the play button. */
export async function loadStill(token: string, { baseUrl, width, height }: TestVideo): Promise<StillResult> {
    const startedAt = performance.now();
    const response = await fetch(`${baseUrl}=w${width ?? 4096}-h${height ?? 4096}-no`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Google answered ${response.status} to the picture`);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { url: URL.createObjectURL(blob), ...size, ms: performance.now() - startedAt };
}

/** Lets the server copy the video to our storage. */
export async function copyVideo(slot: number, { baseUrl }: TestVideo, version: VideoVersion): Promise<CopyResult> {
    const runId = crypto.randomUUID();
    await call({ action: 'copy', slot, version, runId, baseUrl });
    const deadline = Date.now() + COPY_TIMEOUT_MS;
    while (Date.now() < deadline) {
        await wait(CHECK_MS);
        const answer = await call<VideoCopyAnswer>({ action: 'check', slot, version, runId }).catch((error) => {
            console.warn('The copy was not checked:', error);
            return null;
        });
        if (answer?.status === 'failed') throw new Error(answer.error);
        if (answer?.status === 'done') return answer;
    }
    throw new Error('The copy did not finish within 15 minutes');
}

/** Tries to get a small version without our server. */
export async function loadSmall(token: string, { baseUrl }: TestVideo, version: VideoVersion): Promise<SmallResult> {
    const startedAt = performance.now();
    const response = await fetch(`${baseUrl}=${version}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Google answered ${response.status}`);
    const type = response.headers.get('Content-Type') ?? '';
    if (!type.startsWith('video/')) {
        await response.body?.cancel();
        throw new Error(`Google sent ${type || 'something unknown'} instead of a video`);
    }
    const blob = await response.blob();
    return { url: URL.createObjectURL(blob), version, bytes: blob.size, ms: performance.now() - startedAt };
}

/** Loads a small version completely from our storage, so that dragging does not wait for the network. */
export async function loadCopy({ url }: CopyResult): Promise<{ url: string; ms: number }> {
    const startedAt = performance.now();
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The storage answered ${response.status}`);
    return { url: URL.createObjectURL(await response.blob()), ms: performance.now() - startedAt };
}

export const deleteCopies = (): Promise<object> => call({ action: 'delete' });

// ─── Frames ──────────────────────────────────────────────────────────

function once(video: HTMLVideoElement, event: string, start: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
            clearTimeout(timer);
            video.removeEventListener(event, onEvent);
            video.removeEventListener('error', onError);
            if (error) reject(error);
            else resolve();
        };
        const onEvent = () => finish();
        const onError = () => finish(new Error(`This browser can't play the video: ${video.error?.message || video.error?.code}`));
        const timer = setTimeout(() => finish(new Error(`The video did not answer in time (${event})`)), VIDEO_TIMEOUT_MS);
        video.addEventListener(event, onEvent);
        video.addEventListener('error', onError);
        start();
    });
}

/** @returns How long it took, in ms. */
async function seek(video: HTMLVideoElement, seconds: number): Promise<number> {
    const startedAt = performance.now();
    await once(video, 'seeked', () => { video.currentTime = seconds; });
    return performance.now() - startedAt;
}

/** The frame that the video shows, in its full size. */
export async function takeFrame(video: HTMLVideoElement): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The frame could not be saved'))), 'image/jpeg', 0.95);
    });
}

export function readSmall(source: CanvasImageSource): Uint8ClampedArray {
    const canvas = new OffscreenCanvas(COMPARE_SIZE, COMPARE_SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, COMPARE_SIZE, COMPARE_SIZE);
    return context.getImageData(0, 0, COMPARE_SIZE, COMPARE_SIZE).data;
}

const compare = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => (
    a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length / 2.55
);

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

async function openVideo(url: string): Promise<HTMLVideoElement> {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    try {
        await once(video, 'loadeddata', () => {
            video.src = url;
            video.load();
        });
    } catch (error) {
        closeVideo(video);
        throw error;
    }
    return video;
}

/** Phones can only have a few videos open. */
function closeVideo(video: HTMLVideoElement): void {
    video.removeAttribute('src');
    video.load();
}

/**
 * Plays a video once as fast as possible, and keeps small pictures of it. Browsers need long to jump
 * to a place in a video, but playing is quick, and the pictures can then be shown at once.
 */
export async function makeFlipBook(url: string): Promise<FlipBook> {
    const startedAt = performance.now();
    const video = await openVideo(url);
    const making: Promise<{ seconds: number; bitmap: ImageBitmap }>[] = [];
    try {
        const { duration, videoWidth, videoHeight } = video;
        const scale = Math.min(1, PICTURE_MAX_DIMENSION / Math.max(videoWidth, videoHeight));
        const size = { resizeWidth: Math.round(videoWidth * scale), resizeHeight: Math.round(videoHeight * scale) };
        let nextSeconds = 0;
        const onFrame = (_now: number, { mediaTime }: VideoFrameCallbackMetadata) => {
            if (mediaTime >= nextSeconds) {
                making.push(createImageBitmap(video, size).then((bitmap) => ({ seconds: mediaTime, bitmap })));
                nextSeconds = mediaTime + duration / MAX_PICTURES;
            }
            video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
        video.playbackRate = Math.min(MAX_PLAYBACK_RATE, Math.max(1, duration * 1000 / FLIP_BOOK_MS));
        await once(video, 'ended', () => void video.play().catch((error) => console.warn('The video did not play:', error)));
        const pictures = await Promise.all(making);
        if (pictures.length === 0) throw new Error('The browser gave no pictures while playing');
        return { pictures, ms: performance.now() - startedAt };
    } finally {
        closeVideo(video);
    }
}

export const closeFlipBook = ({ pictures }: FlipBook): void => pictures.forEach(({ bitmap }) => bitmap.close());

/**
 * Gets one frame out of the full version, like the app would after a frame was chosen in the small one.
 * With `target`, the chosen frame as `readSmall` gives it, takes a neighbor that looks more like it.
 */
export async function takeFullFrame(
    url: string, frame: number, fps: number, target?: Uint8ClampedArray,
): Promise<{ blob: Blob; width: number; height: number; offset: number; ms: number }> {
    const startedAt = performance.now();
    const video = await openVideo(url);
    try {
        const goTo = (offset: number) => seek(video, Math.max((frame + offset + 0.5) / fps, 0));
        await goTo(0);
        let offset = 0;
        if (target) {
            const atPlace = compare(target, readSmall(video));
            let best = atPlace;
            for (let other = -SEARCHED_NEIGHBORS; other <= SEARCHED_NEIGHBORS; other++) {
                if (other === 0 || frame + other < 0) continue;
                await goTo(other);
                const difference = compare(target, readSmall(video));
                // Frames where hardly anything moves are all alike.
                if (difference < best && difference < atPlace * 0.9) {
                    best = difference;
                    offset = other;
                }
            }
            await goTo(offset);
        }
        const blob = await takeFrame(video);
        return { blob, offset, width: video.videoWidth, height: video.videoHeight, ms: performance.now() - startedAt };
    } finally {
        closeVideo(video);
    }
}

/**
 * Whether both versions show the same frame at the same time. For some moments, tells how many frames
 * the small version is off. Null where nothing moves, so that frames can't be told apart.
 */
export async function matchFrames(fullUrl: string, smallUrl: string, fps: number): Promise<(number | null)[]> {
    const full = await openVideo(fullUrl);
    try {
        const small = await openVideo(smallUrl);
        try {
            const frameCount = Math.floor(Math.min(full.duration, small.duration) * fps);
            const offsets: (number | null)[] = [];
            for (let moment = 1; moment <= MATCHED_MOMENTS; moment++) {
                const frame = Math.floor(frameCount * moment / (MATCHED_MOMENTS + 1));
                await seek(full, (frame + 0.5) / fps);
                const target = readSmall(full);
                const around: { offset: number; pixels: Uint8ClampedArray }[] = [];
                for (let offset = -MATCHED_NEIGHBORS; offset <= MATCHED_NEIGHBORS; offset++) {
                    if (frame + offset < 0) continue;
                    await seek(small, (frame + offset + 0.5) / fps);
                    around.push({ offset, pixels: readSmall(small) });
                }
                const isMoving = around.slice(1).every(({ pixels }, index) => compare(pixels, around[index].pixels) >= MIN_MOVEMENT);
                const [best] = around.map(({ offset, pixels }) => ({ offset, difference: compare(target, pixels) }))
                    .sort((a, b) => a.difference - b.difference);
                offsets.push(isMoving ? best.offset : null);
            }
            return offsets;
        } finally {
            closeVideo(small);
        }
    } finally {
        closeVideo(full);
    }
}

/** Opens a video like the frame picker would, and measures how it behaves. */
export async function measureFrames(url: string, fpsAtGoogle: number | undefined, still: StillResult | undefined): Promise<FrameResult> {
    const startedAt = performance.now();
    const video = await openVideo(url);
    try {
        const openMs = performance.now() - startedAt;
        const fps = fpsAtGoogle || DEFAULT_FPS;
        const { duration, videoWidth: width, videoHeight: height } = video;

        await seek(video, 0);
        const firstFrameUrl = URL.createObjectURL(await takeFrame(video));
        let stillPixels: Uint8ClampedArray | undefined;
        if (still) {
            const bitmap = await createImageBitmap(await (await fetch(still.url)).blob());
            stillPixels = readSmall(bitmap);
            bitmap.close();
        }
        const firstDifference = stillPixels ? compare(stillPixels, readSmall(video)) : null;

        const steps: number[] = [];
        for (let step = 1; step <= TIMED_STEPS && step / fps < duration; step++) steps.push(await seek(video, step / fps));

        let closestSeconds = stillPixels ? 0 : null;
        let closestDifference = firstDifference;
        const jumps: number[] = [];
        const times = [0.5, 1, 2, 3, ...Array.from({ length: COMPARED_FRAMES }, (_, index) => duration * (index + 1) / (COMPARED_FRAMES + 1))];
        for (const time of times.filter((seconds) => seconds < duration)) {
            jumps.push(await seek(video, time));
            if (!stillPixels) continue;
            const difference = compare(stillPixels, readSmall(video));
            if (difference < closestDifference!) {
                closestDifference = difference;
                closestSeconds = time;
            }
        }
        return {
            width, height, duration, fps, openMs, stepMs: steps.length ? average(steps) : 0, jumpMs: jumps.length ? average(jumps) : 0,
            firstFrameUrl, firstDifference, closestSeconds, closestDifference,
        };
    } finally {
        closeVideo(video);
    }
}
