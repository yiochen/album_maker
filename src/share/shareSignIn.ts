import { getSupabase } from '../services/sync/supabaseClient';
import { SHARE_PATH } from '../utils/shareLink';

const RETURN_KEY = 'album-maker-share-return';
const FAILED_KEY = 'album-maker-share-sign-in-failed';
const TIMEOUT_MS = 10_000;

interface ReturnPlace {
    code: string;
    /** 0-based. */
    pageIndex: number;
}

const readPlace = (): ReturnPlace | null => {
    try {
        return JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? 'null') as ReturnPlace | null;
    } catch {
        return null;
    }
};

/** Goes to Google. The link's code stays in this tab, because an address with it would end up in logs. */
export async function signInToComment(place: ReturnPlace): Promise<void> {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(place));
    const supabase = await getSupabase();
    const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        // With a slash, so that `finishSignIn` goes to another address. Otherwise it would not load the page.
        options: { redirectTo: `${window.location.origin}${SHARE_PATH}/`, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
}

const params = new URLSearchParams(window.location.search);
/** Whether Google has just sent the user back to this page. */
export const isReturningFromSignIn = params.has('code') || params.has('error') || params.has('error_description');

/** Finishes signing in and opens the album again, without the used code in the address. */
export async function finishSignIn(): Promise<void> {
    try {
        const timeout = new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('Signing in timed out')), TIMEOUT_MS);
        });
        const { error } = await Promise.race([getSupabase().then((supabase) => supabase.auth.initialize()), timeout]);
        if (error) throw error;
    } catch (error) {
        console.error('Failed to sign in:', error);
        sessionStorage.setItem(FAILED_KEY, '1');
    }
    window.location.replace(`${SHARE_PATH}#${readPlace()?.code ?? ''}`);
}

export interface SignInReturn {
    pageIndex: number;
    hasFailed: boolean;
}

/** Where the user was before signing in, right after coming back. */
export function getSignInReturn(code: string): SignInReturn | null {
    const place = readPlace();
    if (place?.code !== code) return null;
    return { pageIndex: place.pageIndex, hasFailed: sessionStorage.getItem(FAILED_KEY) !== null };
}

/** Opening the link again later starts at the first page. */
export function forgetSignInReturn(): void {
    sessionStorage.removeItem(RETURN_KEY);
    sessionStorage.removeItem(FAILED_KEY);
}

/** Google refuses to sign people in inside the browsers of chat apps. */
export const isInAppBrowser = /; wv\)|FBAN|FBAV|Instagram|Line\/|MicroMessenger|WhatsApp/.test(navigator.userAgent);
