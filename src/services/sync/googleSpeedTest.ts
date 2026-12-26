/**
 * Compares ways to get small versions of picked Google photos onto this device. Only for the speed
 * test on a deploy preview. Nothing is added to an album.
 */
import type { GoogleImportAnswer } from '../../types/server';
import type { SpeedTestAnswer } from '../../types/speedTest';
import { PREVIEW_MAX_DIMENSION } from '../../utils/assetSizes';
import { assetUrl } from '../../utils/assets';
import { callFunction } from './assetApi';
import { getSupabase } from './supabaseClient';

const PARALLEL_DOWNLOADS = 6;
const PICKING_CHECK_MS = 2000;
const PICKING_TIMEOUT_MS = 15 * 60_000;
/** Like the import of today, see googleImport.ts. */
const PROGRESS_CHECK_MS = 1500;
const MAX_PROGRESS_CHECK_MS = 5000;
const IMPORT_TIMEOUT_MS = 15 * 60_000;

export type Picked = Extract<SpeedTestAnswer, { status: 'picked' }>;

export interface SpeedResult {
    /** Since the start, in ms. Null if no photo arrived. */
    firstMs: number | null;
    halfMs: number | null;
    allMs: number;
    totalCount: number;
    loadedCount: number;
    averageKb: number;
    /** Size and type of the first photo, to see what Google sends. */
    sample: string;
    /** What went wrong, without repetitions. */
    errors: string[];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Notes when photos arrive. A photo only counts once the browser could decode it. */
class Stopwatch {
    private readonly startedAt = performance.now();
    private readonly arrivals: number[] = [];
    private readonly errors = new Set<string>();
    private bytes = 0;
    private sample = '';
    private readonly totalCount: number;
    private readonly onPhoto: (photo: Blob) => void;

    constructor(totalCount: number, onPhoto: (photo: Blob) => void) {
        this.totalCount = totalCount;
        this.onPhoto = onPhoto;
    }

    async measure(load: () => Promise<Response>): Promise<void> {
        try {
            const response = await load();
            if (!response.ok) throw new Error(`Answer ${response.status}: ${(await response.text()).slice(0, 100)}`);
            const blob = await response.blob();
            const bitmap = await createImageBitmap(blob);
            this.sample ||= `${bitmap.width} x ${bitmap.height}, ${blob.type}`;
            bitmap.close();
            this.arrivals.push(performance.now() - this.startedAt);
            this.bytes += blob.size;
            this.onPhoto(blob);
        } catch (error) {
            this.fail(error);
        }
    }

    fail(error: unknown): void {
        this.errors.add(error instanceof Error ? error.message : String(error));
    }

    finish(): SpeedResult {
        const loadedCount = this.arrivals.length;
        return {
            firstMs: this.arrivals[0] ?? null,
            halfMs: this.arrivals[Math.ceil(this.totalCount / 2) - 1] ?? null,
            allMs: performance.now() - this.startedAt,
            totalCount: this.totalCount,
            loadedCount,
            averageKb: loadedCount ? Math.round(this.bytes / loadedCount / 1024) : 0,
            sample: this.sample,
            errors: [...this.errors].slice(0, 3),
        };
    }
}

async function runInParallel<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
    const queue = [...items];
    await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) await work(item);
    }));
}

export async function waitForPick(sessionId: string): Promise<Picked> {
    const deadline = Date.now() + PICKING_TIMEOUT_MS;
    while (Date.now() < deadline) {
        const answer = await callFunction<SpeedTestAnswer>('google-speed-test', 'POST', { sessionId }).catch((error) => {
            // The connection may break off while the phone shows the picker.
            console.warn('The picker was not checked:', error);
            return null;
        });
        // Browsers slow down pages in the background, which would spoil the times.
        if (answer?.status === 'picked' && document.visibilityState === 'visible') return answer;
        await wait(PICKING_CHECK_MS);
    }
    throw new Error('No photos were picked');
}

/** The new way: small versions straight from Google. */
export async function loadFromGoogle({ token, photos }: Picked, onPhoto: (photo: Blob) => void): Promise<SpeedResult> {
    const stopwatch = new Stopwatch(photos.length, onPhoto);
    await runInParallel(photos, ({ baseUrl }) => stopwatch.measure(() => (
        fetch(`${baseUrl}=w${PREVIEW_MAX_DIMENSION}-h${PREVIEW_MAX_DIMENSION}`, { headers: { Authorization: `Bearer ${token}` } })
    )));
    return stopwatch.finish();
}

/** The alternative, if browsers may not ask Google: our server passes the small versions through. */
export async function loadThroughServer({ photos }: Picked, onPhoto: (photo: Blob) => void): Promise<SpeedResult> {
    const { data: { session } } = await (await getSupabase()).auth.getSession();
    const stopwatch = new Stopwatch(photos.length, onPhoto);
    await runInParallel(photos, ({ baseUrl }) => stopwatch.measure(() => fetch('/.netlify/functions/google-speed-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl }),
    })));
    return stopwatch.finish();
}

/** The way of today: the server imports the originals, and this device then gets the small versions. */
export async function loadLikeToday(sessionId: string, { photos }: Picked, onPhoto: (photo: Blob) => void): Promise<SpeedResult> {
    const stopwatch = new Stopwatch(photos.length, onPhoto);
    const deadline = Date.now() + IMPORT_TIMEOUT_MS;
    const seen = new Set<string>();
    const downloads: Promise<void>[] = [];
    for (let checkMs = PROGRESS_CHECK_MS; Date.now() < deadline; checkMs = Math.min(checkMs * 1.2, MAX_PROGRESS_CHECK_MS)) {
        // Without an album, the photos are stored but not added anywhere.
        const answer = await callFunction<GoogleImportAnswer>('google-import', 'POST', { sessionId });
        if (answer.status === 'expired') {
            stopwatch.fail(new Error('The picker session has expired'));
            break;
        }
        if (answer.status !== 'picking') {
            for (const { sourceImageId, assetId } of answer.photos) {
                if (seen.has(sourceImageId)) continue;
                seen.add(sourceImageId);
                downloads.push(stopwatch.measure(() => fetch(assetUrl(assetId, 'preview'))));
            }
            if (answer.status === 'done') {
                if (answer.failedFilenames.length > 0) stopwatch.fail(new Error(`Not imported: ${answer.failedFilenames.join(', ')}`));
                break;
            }
        }
        await wait(checkMs);
    }
    if (Date.now() >= deadline) stopwatch.fail(new Error('Stopped after 15 minutes'));
    await Promise.all(downloads);
    return stopwatch.finish();
}
