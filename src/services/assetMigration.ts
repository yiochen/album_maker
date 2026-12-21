/**
 * Migration from device-local image URLs to Asset IDs.
 *
 * Old albums stored URLs such as `/__local__/uploaded/full/<uuid>`, backed by `uploadedImages`.
 * Every step is idempotent and commits on its own, so an interrupted run continues on the next
 * start. An upload whose bytes can't be read stays in `uploadedImages`, and the album refers to it
 * by a `legacy-` ID that the service worker can still serve.
 */
import { assetDB, db } from '../db';
import type { LegacyUploadedImageRecord } from '../db';
import { computeAssetId, dummyAssetId, legacyAssetId, parseLegacyAssetId } from '../utils/assets';

type JsonObject = Record<string, unknown>;

const LEGACY_IMAGE_FIELDS = ['fullUrl', 'previewUrl', 'thumbnailUrl', 'importStage', 'importProgress'];

/** Matches stored album JSON that still has legacy fields or IDs, without parsing it. */
const NEEDS_MIGRATION = /"(?:fullUrl|previewUrl|thumbnailUrl)":|"assetId":"legacy-/;

const isObject = (value: unknown): value is JsonObject => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

function assetIdFromLegacyUrl(url: string): string {
    const upload = /\/__local__\/uploaded\/(?:full|preview|thumb)\/([^/?#]+)/.exec(url);
    if (upload) return legacyAssetId(upload[1]);

    const dummy = /\/__local__\/dummyColors\/(?:(?:full|preview|thumb)\/)?([0-9a-fA-F]{6})\/(\d+)x(\d+)/.exec(url);
    if (dummy) return dummyAssetId(dummy[1], Number(dummy[2]), Number(dummy[3]));

    // Unknown origin. Keep the reference inside the ID rather than dropping it.
    return legacyAssetId(url);
}

/** Replace the legacy fields of an image content or pool image. Returns the same object if there are none. */
function convertImage(image: JsonObject): JsonObject {
    if ('assetId' in image && !LEGACY_IMAGE_FIELDS.some((field) => field in image)) return image;

    const url = [image.fullUrl, image.previewUrl, image.thumbnailUrl]
        .find((candidate): candidate is string => typeof candidate === 'string' && candidate !== '');
    const rest = Object.fromEntries(Object.entries(image).filter(([key]) => !LEGACY_IMAGE_FIELDS.includes(key)));
    return { ...rest, assetId: image.assetId ?? (url ? assetIdFromLegacyUrl(url) : null) };
}

async function relinkImage(image: JsonObject): Promise<JsonObject> {
    const legacyId = typeof image.assetId === 'string' ? parseLegacyAssetId(image.assetId) : null;
    const assetId = legacyId !== null ? await assetDB.findIdByLegacyId(legacyId) : undefined;
    return assetId ? { ...image, assetId } : image;
}

const migrateImage = async (image: JsonObject): Promise<JsonObject> => relinkImage(convertImage(image));

/** Map in order, returning the original array when no item changed. */
async function mapIfChanged(items: unknown[], map: (item: unknown) => Promise<unknown>): Promise<unknown[]> {
    const mapped: unknown[] = [];
    for (const item of items) mapped.push(await map(item));
    return mapped.some((item, index) => item !== items[index]) ? mapped : items;
}

async function migrateSpread(spread: unknown): Promise<unknown> {
    if (!isObject(spread) || !Array.isArray(spread.elements)) return spread;
    const elements = await mapIfChanged(spread.elements, async (element) => {
        if (!isObject(element) || element.type !== 'image' || !isObject(element.content)) return element;
        const content = await migrateImage(element.content);
        return content === element.content ? element : { ...element, content };
    });
    if (elements === spread.elements) return spread;
    // A thumbnail rendered while the references were unresolved must not be reused.
    return { ...spread, elements, versionId: crypto.randomUUID() };
}

/**
 * Rewrite an album document of any version to reference Asset IDs.
 * Does not validate: malformed parts pass through for the schema check to reject.
 */
export async function migrateAlbumDocument(album: unknown): Promise<{ album: unknown; changed: boolean }> {
    if (!isObject(album)) return { album, changed: false };

    const spreads = Array.isArray(album.spreads) ? await mapIfChanged(album.spreads, migrateSpread) : album.spreads;
    const imagePool = Array.isArray(album.imagePool)
        ? await mapIfChanged(album.imagePool, async (image) => {
            if (!isObject(image)) return image;
            const migrated = await migrateImage(image);
            // Unlike placeholders on a spread, a pool image always needs an ID.
            return migrated.assetId === null ? { ...migrated, assetId: legacyAssetId('unknown') } : migrated;
        })
        : album.imagePool;

    if (spreads === album.spreads && imagePool === album.imagePool) return { album, changed: false };
    return { album: { ...album, spreads, imagePool }, changed: true };
}

/** `uploadedImages` never recorded its source, so recover it from the albums that use the upload. */
function collectUploadSources(albums: unknown[]): Map<string, string> {
    const sources = new Map<string, string>();
    const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
            value.forEach(visit);
            return;
        }
        if (!isObject(value)) return;
        if (typeof value.sourceId === 'string' && typeof value.fullUrl === 'string') {
            const uploadId = parseLegacyAssetId(assetIdFromLegacyUrl(value.fullUrl));
            if (uploadId) sources.set(uploadId, value.sourceId);
        }
        Object.values(value).forEach(visit);
    };
    albums.forEach(visit);
    return sources;
}

async function moveUpload(upload: LegacyUploadedImageRecord, sourceId: string): Promise<void> {
    // An interrupted Google Photos import can lack the original. The largest variant is then all there is.
    const original = upload.blob ?? upload.previewBlob ?? upload.thumbnailBlob;
    if (!original) return;

    await assetDB.replaceUpload(upload.id, {
        id: await computeAssetId(original),
        original,
        preview: upload.previewBlob,
        thumb: upload.thumbnailBlob,
        filename: upload.filename,
        mimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        sourceId,
        sourceImageId: upload.sourceImageId,
        createdAt: upload.createdAt,
    });
}

async function runMigration(): Promise<void> {
    const uploadIds = await db.uploadedImages.toCollection().primaryKeys();
    const albumRecords = (await db.albums.toArray()).flatMap((record) => {
        if (!NEEDS_MIGRATION.test(record.data)) return [];
        try {
            return [{ record, album: JSON.parse(record.data) as unknown }];
        } catch (error) {
            console.error(`Skipping unreadable album ${record.id}:`, error);
            return [];
        }
    });

    const sources = collectUploadSources(albumRecords.map(({ album }) => album));
    for (const uploadId of uploadIds) {
        try {
            const upload = await db.uploadedImages.get(uploadId);
            if (upload) await moveUpload(upload, sources.get(uploadId) ?? 'uploaded');
        } catch (error) {
            console.error(`Failed to migrate upload ${uploadId}; keeping the original record:`, error);
        }
    }

    for (const { record, album } of albumRecords) {
        const migrated = await migrateAlbumDocument(album);
        if (!migrated.changed) continue;
        const data = JSON.stringify(migrated.album);
        // Written directly so lastModified, and with it the album order, stays the same.
        await db.transaction('rw', db.albums, async () => {
            const current = await db.albums.get(record.id);
            if (current?.data === record.data) await db.albums.put({ ...current, data });
        });
    }
}

let activeMigration: Promise<void> | null = null;

/** Move all pre-Asset uploads and albums in IndexedDB to Asset IDs. Concurrent calls share one run. */
export function migrateToAssets(): Promise<void> {
    activeMigration ??= runMigration().finally(() => {
        activeMigration = null;
    });
    return activeMigration;
}
