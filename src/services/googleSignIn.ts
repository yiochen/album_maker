/** Google's sign-in window, which asks the user for access to Google Photos. */
import { SourceUserError } from '../sources/types';

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
const SCRIPT_ID = 'google-gsi-script';
const LOAD_TIMEOUT_MS = 5000;

/** Only the photos that the user picks. */
export const PICK_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
/** Adding photos and albums, but not seeing or changing what is there. */
export const ADD_SCOPE = 'https://www.googleapis.com/auth/photoslibrary.appendonly';

interface CodeResponse {
    code?: string;
    error?: string;
}

interface CodeClient {
    callback: (response: CodeResponse) => void;
    requestCode: () => void;
}

declare const google: {
    accounts: {
        oauth2: {
            initCodeClient: (config: {
                client_id: string;
                scope: string;
                ux_mode: 'popup';
                callback: (response: CodeResponse) => void;
                /** The window did not open, or was closed before finishing. */
                error_callback: (error: { type: string }) => void;
            }) => CodeClient;
            revoke: (token: string, callback: () => void) => void;
        };
    };
};

const isLoaded = () => typeof google !== 'undefined' && !!google.accounts?.oauth2;

let loading: Promise<void> | null = null;

/** Has to be done before `requestGoogleCode`. */
export function loadGoogleSignIn(): Promise<void> {
    if (!CLIENT_ID) return Promise.reject(new Error('Missing VITE_GOOGLE_CLIENT_ID for Google Photos'));
    if (isLoaded()) return Promise.resolve();
    loading ??= new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.id = SCRIPT_ID;
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        const fail = (message: string) => {
            clearTimeout(timer);
            script.remove();
            loading = null;
            reject(new Error(message));
        };
        const timer = setTimeout(() => fail('Google Identity Services took too long to load'), LOAD_TIMEOUT_MS);
        script.onload = () => {
            clearTimeout(timer);
            resolve();
        };
        script.onerror = () => fail('Failed to load Google Identity Services');
        document.head.appendChild(script);
    });
    return loading;
}

/**
 * Opens the sign-in window, and returns the code that the server turns into access. Call it straight
 * from a tap, or the browser blocks the window.
 */
export const requestGoogleCode = (scopes: string[]): Promise<string> => new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initCodeClient({
        client_id: CLIENT_ID,
        scope: scopes.join(' '),
        ux_mode: 'popup',
        callback: () => {},
        error_callback: ({ type }) => {
            if (type === 'popup_failed_to_open') {
                reject(new SourceUserError('Your browser blocked the Google sign-in window. Allow pop-ups for this site and retry.'));
            } else if (type === 'popup_closed') {
                reject(new SourceUserError('Google sign-in was closed before it finished.'));
            } else {
                reject(new Error(`Google sign-in failed: ${type}`));
            }
        },
    });
    client.callback = ({ code, error }) => {
        if (code?.trim()) resolve(code.trim());
        else if (error === 'access_denied') reject(new SourceUserError('Google Photos was not connected, because access was not given.'));
        else reject(new Error(error ?? 'Missing authorization code'));
    };
    client.requestCode();
});

export const revokeGoogleToken = (token: string): void => google.accounts.oauth2.revoke(token, () => {});
