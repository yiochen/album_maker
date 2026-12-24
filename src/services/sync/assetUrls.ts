/**
 * Answers the service worker when it needs URLs for photos that are not on this device, and has
 * images loaded again once photos that were missing have arrived.
 */
import { ASSET_URLS_QUERY } from '../../swMessages';
import type { AssetUrlsQuery, AssetUrlsReply } from '../../swMessages';
import { useSyncStore } from '../../states/syncStore';
import { MAX_ASSET_URLS } from '../../types/server';
import { canStoreAssets, findReadyAssets, getAssetUrls, ServerRefusedError } from './assetApi';

const CHECK_MS = 3000;
const MAX_CHECK_MS = 60_000;

const { getState, setState } = useSyncStore;

/** Photos that something on screen needs, but the server did not have or could not be asked for. */
const awaitedIds = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let checkMs = CHECK_MS;

async function answer({ items }: AssetUrlsQuery): Promise<AssetUrlsReply> {
    const { account } = getState();
    if (!account || account.isEnabled === false) return { status: 'none' };
    const awaitAssets = (ids: string[]) => {
        if (ids.length === 0) return;
        ids.forEach((id) => awaitedIds.add(id));
        checkMs = CHECK_MS;
        scheduleCheck();
    };
    try {
        if (!await canStoreAssets()) return { status: 'none' };
        const { urls, expiresAt } = await getAssetUrls({ items });
        awaitAssets(items.filter((_, index) => !urls[index]).map(({ id }) => id));
        return { status: 'ok', urls, expiresAt };
    } catch (error) {
        if (error instanceof ServerRefusedError && error.code === 'not-enabled') return { status: 'none' };
        console.warn('Failed to get photo URLs:', error);
        awaitAssets(items.map(({ id }) => id));
        return { status: 'unavailable' };
    }
}

function scheduleCheck(): void {
    clearTimeout(timer);
    if (awaitedIds.size > 0) timer = setTimeout(() => void checkAwaitedAssets(), checkMs);
}

/** Has images loaded again if photos have arrived that were missing before. */
export async function checkAwaitedAssets(): Promise<void> {
    clearTimeout(timer);
    if (awaitedIds.size === 0) return;
    if (!getState().account) {
        awaitedIds.clear();
        return;
    }
    checkMs = Math.min(checkMs * 2, MAX_CHECK_MS);
    try {
        const ids = [...awaitedIds];
        const ready: string[] = [];
        for (let i = 0; i < ids.length; i += MAX_ASSET_URLS) {
            ready.push(...await findReadyAssets(ids.slice(i, i + MAX_ASSET_URLS)));
        }
        if (ready.length > 0) {
            ready.forEach((id) => awaitedIds.delete(id));
            setState({ imageVersion: getState().imageVersion + 1 });
        }
    } catch (error) {
        console.warn('Failed to look for missing photos:', error);
    }
    scheduleCheck();
}

/** Call once at startup, before anything shows images. Also without a server, so that the worker gets an answer. */
export function answerAssetUrlQueries(): void {
    navigator.serviceWorker?.addEventListener('message', (event: MessageEvent<AssetUrlsQuery | undefined>) => {
        if (event.data?.type !== ASSET_URLS_QUERY) return;
        const [port] = event.ports;
        void answer(event.data).then((reply) => port?.postMessage(reply));
    });
    navigator.serviceWorker?.startMessages();
}
