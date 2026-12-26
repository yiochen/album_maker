/** Imports from Google Photos that this device started on the server, and still has to follow. */
import { settingsDB } from '../../db';

export interface PendingImport {
    sessionId: string;
    albumId: string;
    startedAt: number;
    /** How often to ask, and until when, while the user is picking. */
    pickingCheckMs: number;
    pickingEndsAt: number;
    /**
     * The server is done, but did not have the album, so its photos are added when the album is opened.
     * No more originals are to be expected.
     */
    isSettled?: boolean;
}

const pendingKey = (ownerId: string) => `googleImports:${ownerId}`;

export async function readPending(ownerId: string): Promise<PendingImport[]> {
    return JSON.parse(await settingsDB.get(pendingKey(ownerId)) ?? '[]') as PendingImport[];
}

/** Tabs share the list, so only one may change it at a time. */
export async function changePending(ownerId: string, change: (pending: PendingImport[]) => PendingImport[]): Promise<void> {
    await navigator.locks.request('google-imports', async () => {
        await settingsDB.set(pendingKey(ownerId), JSON.stringify(change(await readPending(ownerId))));
    });
}

export const endPending = (ownerId: string, sessionId: string): Promise<void> => (
    changePending(ownerId, (all) => all.filter((item) => item.sessionId !== sessionId))
);
