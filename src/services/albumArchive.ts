/**
 * Album archive: a zip with the album document and the bytes of every asset it uses.
 *
 *   manifest.json
 *   album.json
 *   assets/<assetId>/{original,preview,thumb}
 */
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import type { Album } from '../types';
import { assetDB } from '../db';
import type { AssetRecord } from '../db';
import { assetUrl, isStoredAssetId, parseDummyAssetId } from '../utils/assets';
import type { AssetSize } from '../utils/assets';
import { collectAssetIds, findPendingAssetIds } from '../utils/albumAssets';
import { SourceUserError } from '../sources/types';
import { ORIGINALS_MISSING } from './sync/pendingPhotos';
import { albumStorage, parseAlbumDocument } from './storage';

const ARCHIVE_FORMAT = 'photo-album-archive';
const ARCHIVE_VERSION = 1;
const VARIANTS = ['original', 'preview', 'thumb'] as const;

type Variant = typeof VARIANTS[number];

/** Everything about an asset except its bytes, plus the mime type of each variant in the zip. */
interface ManifestAsset extends Omit<AssetRecord, Variant | 'id' | 'legacyIds' | 'pickedFile' | 'syncedTo'> {
    files: Partial<Record<Variant, string>>;
}

interface ArchiveManifest {
    format: typeof ARCHIVE_FORMAT;
    version: number;
    exportedAt: number;
    assets: Record<string, ManifestAsset>;
}

export interface AlbumTransferResult {
    album: Album;
    /** Number of photos the album uses whose bytes were not available. */
    missingAssetCount: number;
}

const assetPath = (assetId: string, variant: Variant): string => `assets/${assetId}/${variant}`;

/** Asset IDs whose bytes must travel with the album. Dummy assets are generated on any device. */
const getPortableAssetIds = (album: Album): string[] => (
    [...collectAssetIds(album)].filter((id) => !parseDummyAssetId(id))
);

const VARIANT_SIZES: Record<Variant, AssetSize> = { original: 'full', preview: 'preview', thumb: 'thumb' };

/** Bytes that may only be on the server. The service worker gets them from there. */
async function fetchVariant(assetId: string, variant: Variant): Promise<Blob | undefined> {
    const response = await fetch(assetUrl(assetId, VARIANT_SIZES[variant]));
    return response.ok ? response.blob() : undefined;
}

/** Everything about an asset except its bytes. Photos from other devices have no record here. */
function describeAsset(album: Album, assetId: string, record: AssetRecord | undefined): Omit<ManifestAsset, 'files'> {
    const image = record ?? album.imagePool.find((candidate) => candidate.assetId === assetId);
    return {
        filename: image?.filename ?? assetId,
        mimeType: image?.mimeType ?? 'image/jpeg',
        width: image?.width ?? 0,
        height: image?.height ?? 0,
        sourceId: image?.sourceId ?? 'uploaded',
        sourceImageId: image?.sourceImageId ?? assetId,
        createdAt: image?.createdAt ?? Date.now(),
    };
}

/** Download an album and its assets as one zip. */
export async function exportAlbumArchive(album: Album): Promise<AlbumTransferResult> {
    if (findPendingAssetIds(album).length > 0) throw new SourceUserError(ORIGINALS_MISSING);
    const zip = new JSZip();
    const assets: ArchiveManifest['assets'] = {};
    let missingAssetCount = 0;

    for (const assetId of getPortableAssetIds(album)) {
        const record = await assetDB.get(assetId);
        // Only an original makes the photo usable elsewhere.
        const original = record?.original ?? await fetchVariant(assetId, 'original');
        if (!original) {
            missingAssetCount += 1;
            continue;
        }
        const description = describeAsset(album, assetId, record);
        const files: ManifestAsset['files'] = {};
        for (const variant of VARIANTS) {
            const blob = variant === 'original' ? original : record?.[variant] ?? await fetchVariant(assetId, variant);
            if (!blob) continue;
            files[variant] = blob.type || description.mimeType;
            zip.file(assetPath(assetId, variant), blob);
        }
        assets[assetId] = { ...description, files };
    }

    const manifest: ArchiveManifest = {
        format: ARCHIVE_FORMAT,
        version: ARCHIVE_VERSION,
        exportedAt: Date.now(),
        assets,
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('album.json', JSON.stringify(album, null, 2));

    // Photos are already compressed, so storing them as-is is faster and no larger.
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    saveAs(blob, `${album.name.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.zip`);
    return { album, missingAssetCount };
}

async function isZip(file: File): Promise<boolean> {
    const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    return first === 0x50 && second === 0x4b; // "PK"
}

async function readZipJson(zip: JSZip, path: string): Promise<unknown> {
    const entry = zip.file(path);
    if (!entry) throw new Error(`Album archive has no ${path}`);
    return JSON.parse(await entry.async('string'));
}

async function readArchivedAsset(zip: JSZip, id: string, entry: ManifestAsset): Promise<AssetRecord | null> {
    const readVariant = async (variant: Variant): Promise<Blob | undefined> => {
        const type = entry.files[variant];
        const file = zip.file(assetPath(id, variant));
        if (type === undefined || !file) return undefined;
        // The service worker serves this type from the app's origin, so don't let a file claim to be a page.
        const safeType = type.startsWith('image/') ? type : 'application/octet-stream';
        return new Blob([await file.async('arraybuffer')], { type: safeType });
    };

    const original = await readVariant('original');
    if (!original) return null;
    const { filename, mimeType, width, height, sourceId, sourceImageId, createdAt } = entry;
    return {
        id,
        original,
        preview: await readVariant('preview'),
        thumb: await readVariant('thumb'),
        filename,
        mimeType,
        width,
        height,
        sourceId,
        sourceImageId,
        createdAt,
    };
}

async function importArchive(file: File): Promise<Album> {
    const zip = await JSZip.loadAsync(file, { checkCRC32: true });
    const manifest = await readZipJson(zip, 'manifest.json') as Partial<ArchiveManifest>;
    if (manifest.format !== ARCHIVE_FORMAT || !manifest.assets) throw new Error('Not an album archive');
    if (manifest.version !== ARCHIVE_VERSION) {
        throw new Error(`Unsupported album archive version ${manifest.version}`);
    }

    const album = await parseAlbumDocument(await readZipJson(zip, 'album.json'));
    const storedIds = new Set(await assetDB.getAllIds());
    for (const assetId of getPortableAssetIds(album)) {
        const entry = manifest.assets[assetId];
        if (!entry || storedIds.has(assetId) || !isStoredAssetId(assetId)) continue;
        const record = await readArchivedAsset(zip, assetId, entry);
        if (record) await assetDB.addIfAbsent(record);
    }
    return album;
}

/**
 * Import an album archive, or a JSON-only export from an older version, as a new album.
 * The album is saved last, so a failed import never leaves a half-restored album behind.
 */
export async function importAlbumFile(file: File): Promise<AlbumTransferResult> {
    const source = await isZip(file)
        ? await importArchive(file)
        : await parseAlbumDocument(JSON.parse(await file.text()));

    // New ID so an import never replaces an existing album
    const album: Album = { ...source, id: crypto.randomUUID(), updatedAt: Date.now() };
    await albumStorage.saveAlbum(album);
    await albumStorage.setCurrentAlbumId(album.id);

    const storedIds = new Set(await assetDB.getAllIds());
    return {
        album,
        missingAssetCount: getPortableAssetIds(album).filter((id) => !storedIds.has(id)).length,
    };
}
