/** Calls to the Netlify Functions that store photos. */
import type {
    AccountInfo, AssetCommitRequest, AssetUploadAnswer, AssetUploadRequest, AssetUrlsAnswer, AssetUrlsRequest,
    GooglePhotosAccess, ServerError,
} from '../../types/server';
import { useSyncStore } from '../../states/syncStore';
import { check, ServerUnavailableError } from './serverApi';
import { getSupabase } from './supabaseClient';

/** How long to believe that the server stores no photos. */
const RECHECK_MS = 5 * 60_000;

/** The server refused for a reason that waiting alone does not fix. */
export class ServerRefusedError extends Error {
    readonly code: ServerError['code'] | undefined;
    /** What the server said about it. */
    readonly detail: string;

    constructor(message: string, code?: ServerError['code'], detail = '') {
        super(message);
        this.code = code;
        this.detail = detail;
    }
}

export async function callFunction<T>(name: string, method: 'GET' | 'POST', body?: object): Promise<T> {
    const supabase = await getSupabase();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new ServerUnavailableError('There is no valid session');

    let response: Response;
    try {
        response = await fetch(`/.netlify/functions/${name}`, {
            method,
            headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
            body: body && JSON.stringify(body),
        });
    } catch (error) {
        throw new ServerUnavailableError(`${name} can't be reached: ${error}`);
    }
    const isJson = response.headers.get('Content-Type')?.includes('json');
    if (response.ok && isJson) return await response.json() as T;

    const { error, code } = isJson ? await response.json() as ServerError : { error: 'Not a function', code: undefined };
    const message = `${name} answered ${response.status}: ${error}`;
    // Without functions, as with `npm run dev:vite`, some other page answers.
    if (code === 'not-configured' || response.status === 404 || (response.ok && !isJson)) {
        throw new ServerRefusedError(message, 'not-configured');
    }
    if ([401, 408, 429].includes(response.status) || response.status >= 500) throw new ServerUnavailableError(message);
    throw new ServerRefusedError(message, code, error);
}

let lastCheck: { isConfigured: boolean; time: number } | undefined;

/** Whether the server stores photos. It may only store albums, if its image storage is not set up. */
export async function canStoreAssets(): Promise<boolean> {
    if (lastCheck && (lastCheck.isConfigured || Date.now() - lastCheck.time < RECHECK_MS)) return lastCheck.isConfigured;
    let isConfigured = false;
    let googlePhotos: GooglePhotosAccess = 'unavailable';
    let googleAlbums: GooglePhotosAccess = 'unavailable';
    let canExport = false;
    try {
        ({ isStorageConfigured: isConfigured, googlePhotos, googleAlbums, canExport } = await callFunction<AccountInfo>('account', 'GET'));
    } catch (error) {
        if (!(error instanceof ServerRefusedError)) throw error;
    }
    lastCheck = { isConfigured, time: Date.now() };
    useSyncStore.setState({ googlePhotos, googleAlbums, canExport });
    return isConfigured;
}

export const requestUpload = (request: AssetUploadRequest): Promise<AssetUploadAnswer> => (
    callFunction('asset-upload', 'POST', request)
);

export async function uploadOriginal(url: string, file: Blob, mimeType: string): Promise<void> {
    let response: Response;
    try {
        response = await fetch(url, { method: 'PUT', body: file, headers: { 'Content-Type': mimeType } });
    } catch (error) {
        throw new ServerUnavailableError(`The upload broke off: ${error}`);
    }
    if (response.status >= 500 || response.status === 429) throw new ServerUnavailableError(`The storage answered ${response.status}`);
    if (!response.ok) throw new Error(`The storage refused the upload with ${response.status}`);
}

export const commitUpload = (request: AssetCommitRequest): Promise<object> => (
    callFunction('asset-commit', 'POST', request)
);

export const getAssetUrls = (request: AssetUrlsRequest): Promise<AssetUrlsAnswer> => (
    callFunction('asset-urls', 'POST', request)
);

/** Those of up to `MAX_ASSET_URLS` assets that the server has in all sizes. */
export async function findReadyAssets(ids: string[]): Promise<string[]> {
    const supabase = await getSupabase();
    const rows: { id: string }[] = check(await supabase.from('assets').select('id').eq('status', 'ready').in('id', ids));
    return rows.map((row) => row.id);
}
