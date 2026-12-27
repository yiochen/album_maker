/**
 * Finds out what Google sends for videos, and how well this device picks frames from them. Only for
 * the video test on a deploy preview. Nothing is added to an album.
 */
import type { TestVideo, VideoCopyAnswer, VideoListAnswer } from '../../types/videoTest';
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

export interface StillResult { url: string; width: number; height: number; ms: number }
export interface CopyResult { url: string; bytes: number; mimeType: string; ms: number }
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
export async function copyVideo(slot: number, { baseUrl }: TestVideo): Promise<CopyResult> {
    const runId = crypto.randomUUID();
    await call({ action: 'copy', slot, runId, baseUrl });
    const deadline = Date.now() + COPY_TIMEOUT_MS;
    while (Date.now() < deadline) {
        await wait(CHECK_MS);
        const answer = await call<VideoCopyAnswer>({ action: 'check', slot, runId }).catch((error) => {
            console.warn('The copy was not checked:', error);
            return null;
        });
        if (answer?.status === 'failed') throw new Error(answer.error);
        if (answer?.status === 'done') return answer;
    }
    throw new Error('The copy did not finish within 15 minutes');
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

function readSmall(source: CanvasImageSource): Uint8ClampedArray {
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

/** Opens the copy like the frame picker would, and measures how it behaves. */
export async function measureFrames(url: string, fpsAtGoogle: number | undefined, still: StillResult | undefined): Promise<FrameResult> {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    try {
        const startedAt = performance.now();
        await once(video, 'loadeddata', () => {
            video.src = url;
            video.load();
        });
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
        // Phones can only have a few videos open.
        video.removeAttribute('src');
        video.load();
    }
}
