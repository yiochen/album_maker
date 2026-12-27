/** What the camera wrote into a photo's file. It is read when it is shown, and never stored in the album. */
import exifr from 'exifr';
import { assetDB } from '../db';
import { useSyncStore } from '../states/syncStore';
import type { PoolImage } from '../types';
import { isPendingAssetId } from '../utils/assets';
import { toCameraInfo, type CameraInfo } from '../utils/cameraInfo';
import { canStoreAssets, getAssetUrls } from './sync/assetApi';

export type CameraInfoResult =
    | { status: 'found'; info: CameraInfo }
    /** The file has nothing about a camera. */
    | { status: 'none' }
    /** Google's original is not on the server yet. */
    | { status: 'arriving' }
    | { status: 'unavailable' };

/** Cameras write it at the start of the file, so there is no need to load all of a large photo. */
const START_BYTES = 512 * 1024;
const FIELDS = [
    'Make', 'Model', 'LensModel', 'FNumber', 'ExposureTime', 'ISO', 'FocalLength', 'FocalLengthIn35mmFormat', 'Flash', 'DateTimeOriginal',
];

async function parse(file: Blob): Promise<CameraInfo | null> {
    try {
        const tags = await exifr.parse(file, { pick: FIELDS, translateValues: false }) as Record<string, unknown> | undefined;
        return tags ? toCameraInfo(tags) : null;
    } catch {
        // Some formats, such as WebP, are not supported.
        return null;
    }
}

/** Stops loading after `maxBytes`. A `Range` header would need another CORS rule at the storage. */
async function loadStart(url: string, maxBytes: number): Promise<{ file: Blob; isComplete: boolean }> {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`The storage answered ${response.status}`);
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (size < maxBytes) {
        const { done, value } = await reader.read();
        if (done) return { file: new Blob(chunks), isComplete: true };
        chunks.push(value);
        size += value.length;
    }
    await reader.cancel();
    return { file: new Blob(chunks), isComplete: false };
}

/** HEIC files are made of boxes, the first of which is `ftyp`. */
const hasBoxes = async (file: Blob): Promise<boolean> => await file.slice(4, 8).text() === 'ftyp';

/** Undefined if the server does not have the photo, or can't be asked. */
async function readFromServer(assetId: string): Promise<CameraInfo | null | undefined> {
    const { account } = useSyncStore.getState();
    if (!account || account.isEnabled === false || !await canStoreAssets()) return undefined;
    const { urls: [url] } = await getAssetUrls({ items: [{ id: assetId, size: 'original' }] });
    if (!url) return undefined;
    const start = await loadStart(url, START_BYTES);
    const info = await parse(start.file);
    if (info || start.isComplete || !await hasBoxes(start.file)) return info;
    // These may have it anywhere.
    return parse((await loadStart(url, Infinity)).file);
}

async function read({ assetId }: PoolImage): Promise<CameraInfoResult> {
    if (isPendingAssetId(assetId)) return { status: 'arriving' };
    const record = await assetDB.get(assetId);
    const file = record?.pickedFile ?? record?.original;
    const local = file && await parse(file);
    if (local) return { status: 'found', info: local };
    // Also if there is a file here: it may be a converted one, which has lost this.
    const info = await readFromServer(assetId).catch((error) => {
        if (file) return undefined;
        throw error;
    });
    if (info) return { status: 'found', info };
    return { status: file || info === null ? 'none' : 'unavailable' };
}

/** By Asset ID, whose bytes never change. */
const known = new Map<string, CameraInfoResult>();

/** Never rejects. */
export async function readCameraInfo(image: PoolImage): Promise<CameraInfoResult> {
    // This is a still that Google has made.
    if (image.video) return { status: 'none' };
    const earlier = known.get(image.assetId);
    if (earlier) return earlier;
    try {
        const result = await read(image);
        if (result.status === 'found' || result.status === 'none') known.set(image.assetId, result);
        return result;
    } catch (error) {
        console.warn('The camera information was not read:', error);
        return { status: 'unavailable' };
    }
}
