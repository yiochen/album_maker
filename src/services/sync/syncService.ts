/**
 * Signs in and out, and decides when albums are synced: shortly after a change, on start, when the
 * app gets the focus or a connection, and once a minute. The syncing itself is in `albumSync.ts`.
 */
import { albumSyncDB, hasUnsyncedChanges } from '../../db';
import { useAlbumStore } from '../../states/albumStore';
import { addNotice, useSyncStore } from '../../states/syncStore';
import type { Account } from '../../states/syncStore';
import { reportNewerAlbum } from '../../states/updateStore';
import { onAlbumsChanged, setSyncOwner } from '../storage';
import { deleteAlbumThumbnails } from '../thumbnailCache';
import { syncAlbums } from './albumSync';
import { clearSyncedAssets, countPendingPhotos, findAlbumsWithPendingPhotos, forgetUploads, onSyncNeeded, uploadPhotos } from './assetSync';
import { checkServerAssets, deleteUnusedAssets } from './assetCleanup';
import { answerAssetUrlQueries, checkAwaitedAssets } from './assetUrls';
import { holdAlbum, isAlbumHeld, onHoldReleased } from './editHold';
import { resumeGoogleImports } from './googleImport';
import { offerLocalUpload } from './localUpload';
import { settlePendingPhotos } from './pendingPhotos';
import { isAccountEnabled, ServerUnavailableError } from './serverApi';
import { onConnectionChanged } from './uploadBatch';
import { getSupabase, hasStoredSession, isServerConfigured } from './supabaseClient';
import { clearLocalTrash, removeExpiredTrash } from './trash';

const ACCOUNT_KEY = 'album-maker-account';
const SIGN_IN_FAILED_KEY = 'album-maker-sign-in-failed';
const SYNC_LOCK = 'album-sync';
const AFTER_CHANGE_MS = 1500;
const POLL_MS = 60_000;
const RETRY_MS = 2000;
const MAX_RETRY_MS = 5 * 60_000;
const SIGN_IN_TIMEOUT_MS = 10_000;

const { getState, setState } = useSyncStore;

// ─── Account ─────────────────────────────────────────────────────────

/** The account is remembered next to the session, so that it is known when the app starts offline. */
function readRememberedAccount(): Account | null {
    if (!hasStoredSession()) return null;
    try {
        return JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null;
    } catch {
        return null;
    }
}

function setAccount(account: Account | null): void {
    if (account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    else localStorage.removeItem(ACCOUNT_KEY);
    // Albums of an account that can't use the server stay on this device.
    setSyncOwner(account?.isEnabled ? account.id : null);
    setState(account ? { account } : {
        account: null, phase: 'idle', albums: {}, failedAlbumIds: [], photoUploads: {}, uploadPhase: 'idle',
        localUpload: null, isLocalUploadOpen: false, googleImport: null,
    });
}

export async function signIn(): Promise<void> {
    const supabase = await getSupabase();
    const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        // Always asks which account to use, since only some are enabled.
        options: { redirectTo: `${window.location.origin}/`, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
}

/**
 * Signs out on this device.
 * @param shouldClear Also deletes the account's albums and their photos from this device, except
 * albums with changes or photos the server lacks.
 * @returns The number of albums that were kept for that reason.
 */
export async function signOut(shouldClear: boolean): Promise<number> {
    const { account } = getState();
    let keptCount = 0;
    let cleared: string[] = [];
    if (account && shouldClear) {
        await syncAfresh();
        const keptIds = await findAlbumsWithPendingPhotos(account.id);
        cleared = await withSyncLock(() => albumSyncDB.clearSynced(account.id, keptIds));
        await clearLocalTrash(account.id);
        keptCount = (await albumSyncDB.getAll(account.id)).filter((sync) => !sync.isDeleted).length;
        await Promise.all(cleared.map(deleteAlbumThumbnails));
    }
    // Before asking the server, so that signing out also works offline.
    setAccount(null);
    const supabase = await getSupabase();
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) console.warn('The server was not told about signing out:', error);
    await announceStoredAlbums();
    // Last, because the editor may have shown them until now.
    if (account && shouldClear) await clearSyncedAssets(account.id, cleared);
    return keptCount;
}

/** Keeps other tabs from syncing, and waits until none does. */
export const withSyncLock = <T>(run: () => Promise<T>): Promise<T> => navigator.locks.request(SYNC_LOCK, run) as Promise<T>;

// ─── Scheduling ──────────────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | undefined;
let retryMs = RETRY_MS;
let running: Promise<void> | null = null;
/** Something had to wait for the end of an edit. */
let isPostponed = false;
let hasStarted = false;
let onStoredAlbumsChanged: () => Promise<void> = async () => {};

function schedule(delayMs: number): void {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), delayMs);
}

async function updateAlbumStates(): Promise<void> {
    const { account } = getState();
    if (!account) return;
    const albums = Object.fromEntries(await Promise.all((await albumSyncDB.getAll(account.id))
        .filter((sync) => !sync.isDeleted)
        .map(async (sync) => [sync.albumId, {
            isSynced: !hasUnsyncedChanges(sync),
            isAwaitingPhotos: sync.upload === 'photos',
            isAwaitingOriginals: hasUnsyncedChanges(sync) && await albumSyncDB.isAwaitingOriginals(sync.albumId),
        }] as const)));
    if (getState().account?.id === account.id) setState({ albums });
}

/** Lets the editor and lists catch up with IndexedDB. */
export async function announceStoredAlbums(): Promise<void> {
    if (isAlbumHeld()) isPostponed = true;
    else await onStoredAlbumsChanged();
    setState({ listVersion: getState().listVersion + 1 });
}

const showConflict = (copyNames: string[]) => {
    if (copyNames.length === 0) return;
    const names = copyNames.map((name) => `“${name}”`).join(', ');
    addNotice(`Another device changed the same album. Your version was kept as ${names}.`);
};

async function runSync(accountId: string): Promise<void> {
    const isEnabled = await isAccountEnabled();
    const { account } = getState();
    if (account?.id !== accountId) return;
    if (account.isEnabled !== isEnabled) setAccount({ ...account, isEnabled });
    if (!isEnabled) return;

    const { conflictCopies, failedAlbumIds, newerAlbumNames } = await syncAlbums(accountId);
    await countPendingPhotos(accountId);
    setState({ failedAlbumIds });
    showConflict(conflictCopies);
    newerAlbumNames.forEach((name) => reportNewerAlbum(name, false));
}

/** Syncs now, or joins a sync that is already running. Never rejects: the store has the outcome. */
export function syncNow(): Promise<void> {
    running ??= (async () => {
        clearTimeout(timer);
        const { account } = getState();
        if (!account) return;
        if (isAlbumHeld()) {
            isPostponed = true;
            return;
        }
        if (!navigator.onLine) {
            setState({ phase: 'waiting' });
            return;
        }
        setState({ phase: 'syncing' });
        try {
            // Tabs share IndexedDB, so only one may sync at a time.
            await withSyncLock(() => runSync(account.id));
            retryMs = RETRY_MS;
            setState({ phase: 'idle' });
            schedule(POLL_MS);
            void uploadMissingPhotos(account.id);
            void checkAwaitedAssets();
            void offerLocalUpload(account.id);
            void resumeGoogleImports();
        } catch (error) {
            if (!(error instanceof ServerUnavailableError)) console.error('Sync failed:', error);
            setState({ phase: 'waiting' });
            schedule(retryMs);
            retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
        }
        await updateAlbumStates();
        await announceStoredAlbums();
        // Something was edited while this was running.
        const hasMore = Object.entries(getState().albums)
            .some(([id, { isSynced, isAwaitingPhotos, isAwaitingOriginals }]) => (
                !isSynced && !isAwaitingPhotos && !isAwaitingOriginals && !getState().failedAlbumIds.includes(id)
            ));
        if (hasMore && getState().phase === 'idle') schedule(AFTER_CHANGE_MS);
    })()
        .catch((error) => console.error('Failed to update after syncing:', error))
        .finally(() => {
            running = null;
        });
    return running;
}

/** Syncs from the start, not as part of a sync that may already have passed what has just changed. */
export async function syncAfresh(): Promise<void> {
    // The click that led here may not have ended yet, and holds the album until then.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await running;
    await syncNow();
}

async function uploadMissingPhotos(accountId: string): Promise<void> {
    await checkServerAssets(accountId).then(forgetUploads).catch((error) => console.warn('The photos on the server were not checked:', error));
    await uploadPhotos();
}

function syncSoon(): void {
    retryMs = RETRY_MS;
    void syncNow();
}

/**
 * Starts syncing in the background. Call it after old data has been migrated.
 * @param onChanged Called after albums in IndexedDB may have been replaced or deleted.
 */
export function startSync(onChanged: () => Promise<void>): void {
    onStoredAlbumsChanged = onChanged;
    if (hasStarted) return;
    hasStarted = true;
    void removeExpiredTrash().then(deleteUnusedAssets)
        .catch((error) => console.warn('Deleted albums were not tidied up:', error));
    void settlePendingPhotos();
    onAlbumsChanged(({ conflictCopyName }) => {
        if (conflictCopyName) {
            showConflict([conflictCopyName]);
            void announceStoredAlbums();
        }
        if (!getState().account?.isEnabled) return;
        void updateAlbumStates();
        // While the server can't be reached, the next attempt is already scheduled.
        if (getState().phase !== 'waiting') schedule(AFTER_CHANGE_MS);
    });
    if (!isServerConfigured) return;

    onSyncNeeded(() => {
        // A sync that is already running may be past the point where it would notice.
        if (running) void running.then(syncSoon);
        else syncSoon();
    });
    onConnectionChanged(() => void uploadPhotos());
    useAlbumStore.subscribe(({ album }, { album: previous }) => {
        if (album?.id !== previous?.id) void resumeGoogleImports();
    });
    window.addEventListener('online', syncSoon);
    window.addEventListener('offline', () => {
        if (getState().account) setState({ phase: 'waiting' });
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') syncSoon();
    });
    window.addEventListener('focus', syncSoon);
    onHoldReleased(() => {
        if (!isPostponed) return;
        isPostponed = false;
        syncSoon();
    });
    holdWhilePointerIsDown();

    if (getState().account) void updateAlbumStates().then(syncSoon);
}

/** A drag changes the album only when it ends, so it must not be replaced before that. */
function holdWhilePointerIsDown(): void {
    let release: (() => void) | null = null;
    const end = () => {
        const releaseNow = release;
        release = null;
        // Lets the handlers that save the drag run first.
        if (releaseNow) setTimeout(releaseNow, 0);
    };
    window.addEventListener('pointerdown', () => {
        release ??= holdAlbum();
    }, true);
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, end, true);
}

/**
 * Restores the account of the last visit, and finishes signing in when the page was opened by the
 * redirect from Google. In that case it opens the app anew and never resolves. Call it before
 * routing, which drops the code from the URL.
 */
export function startAccount(): Promise<void> {
    accountStart ??= restoreAccount();
    return accountStart;
}

let accountStart: Promise<void> | undefined;

async function restoreAccount(): Promise<void> {
    answerAssetUrlQueries();
    if (!isServerConfigured) return;
    setAccount(readRememberedAccount());
    if (sessionStorage.getItem(SIGN_IN_FAILED_KEY)) {
        sessionStorage.removeItem(SIGN_IN_FAILED_KEY);
        setState({ notice: 'Signing in did not work. Please try again.' });
    }

    const params = new URLSearchParams(window.location.search);
    const isSigningIn = params.has('code') || params.has('error_description');
    if (!isSigningIn && !hasStoredSession()) return;

    const isReady = getSupabase().then(async (supabase) => {
        supabase.auth.onAuthStateChange((event, session) => {
            // Nothing may be awaited in here: the client holds a lock while it calls this.
            if (session) {
                const { id, email = '' } = session.user;
                const { account } = getState();
                if (account?.id === id) return;
                setAccount({ id, email, isEnabled: null });
                setTimeout(syncSoon, 0);
            } else if (event === 'SIGNED_OUT' || !hasStoredSession()) {
                setAccount(null);
            }
        });
        const { error } = await supabase.auth.initialize();
        if (error && isSigningIn) throw error;
    });
    const reportFailure = (error: unknown) => {
        console.error('Failed to sign in:', error);
        if (isSigningIn) sessionStorage.setItem(SIGN_IN_FAILED_KEY, '1');
    };
    if (!isSigningIn) {
        isReady.catch(reportFailure);
        return;
    }
    const timeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Signing in timed out')), SIGN_IN_TIMEOUT_MS);
    });
    await Promise.race([isReady, timeout]).catch(reportFailure);

    // To Chrome, this page still belongs to the visit that began at Google. Switching "Desktop site"
    // would repeat that visit with a used code, and Google's own setting would apply to the app.
    // `/edit`, because replacing an address with the same one only reloads it.
    window.location.replace('/edit');
    await new Promise<never>(() => {});
}
