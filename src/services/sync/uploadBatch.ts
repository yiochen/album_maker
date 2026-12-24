/** What the user chose when uploading albums from before signing in. Kept until everything is uploaded. */
import { settingsDB } from '../../db';
import { addNotice } from '../../states/syncStore';

export interface UploadBatch {
    isWifiOnly: boolean;
    /** Photos that are neither on this device nor on the server, by album. */
    missing: { albumName: string; count: number }[];
}

const batchKey = (ownerId: string) => `localUpload:${ownerId}`;

export async function readUploadBatch(ownerId: string): Promise<UploadBatch | null> {
    return JSON.parse(await settingsDB.get(batchKey(ownerId)) ?? 'null') as UploadBatch | null;
}

export const writeUploadBatch = (ownerId: string, batch: UploadBatch): Promise<void> => (
    settingsDB.set(batchKey(ownerId), JSON.stringify(batch))
);

export async function finishUploadBatch(ownerId: string): Promise<void> {
    const batch = await readUploadBatch(ownerId);
    if (!batch) return;
    await settingsDB.delete(batchKey(ownerId));
    const { missing } = batch;
    addNotice(missing.length === 0
        ? 'All uploaded. The server has every album you chose, with all its photos.'
        : `Uploaded, except for photos that are not on this device: ${missing.map(({ albumName, count }) => `“${albumName}” (${count})`).join(', ')}. `
            + 'The server has everything else you chose.');
}

// ─── Connection ──────────────────────────────────────────────────────

/** Network Information API. Only Chrome on Android and ChromeOS has `type`. */
interface NetworkInformation extends EventTarget {
    type?: string;
}
const getConnection = () => (navigator as Navigator & { connection?: NetworkInformation }).connection;

/** Null if the browser does not tell. */
export function isOnWifi(): boolean | null {
    const type = getConnection()?.type;
    return type === undefined ? null : type === 'wifi' || type === 'ethernet';
}

export const onConnectionChanged = (listener: () => void): void => {
    getConnection()?.addEventListener('change', listener);
};

/** Whether photos of the batch may use the current connection. */
export async function mayUploadBatch(ownerId: string): Promise<boolean> {
    if (isOnWifi() !== false) return true;
    return !(await readUploadBatch(ownerId))?.isWifiOnly;
}
