/** Types shared by the app and the Netlify Functions. */

/** Answer of `GET /.netlify/functions/account`. */
export interface AccountInfo {
    email: string;
    /** Whether the image storage is set up on the server. Nothing uses it yet. */
    isStorageConfigured: boolean;
}

export interface ServerError {
    error: string;
    code: 'not-configured' | 'not-signed-in' | 'not-enabled' | 'unavailable' | 'method-not-allowed';
}
