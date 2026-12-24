import type { SupabaseClient } from '@supabase/supabase-js';

const url: string | undefined = import.meta.env.VITE_SUPABASE_URL;
const anonKey: string | undefined = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** Without a server the app works on this device only, and shows nothing about accounts. */
export const isServerConfigured = Boolean(url && anonKey);

const SESSION_KEY = 'album-maker-session';

/** Whether the browser holds a session, even one that can't be renewed right now because it is offline. */
export const hasStoredSession = (): boolean => localStorage.getItem(SESSION_KEY) !== null;

let client: Promise<SupabaseClient> | undefined;

/** Loads the client on first use, so that it costs nothing without a server. */
export function getSupabase(): Promise<SupabaseClient> {
    if (!url || !anonKey) return Promise.reject(new Error('No server is configured'));
    client ??= import('@supabase/supabase-js')
        .then(({ createClient }) => createClient(url, anonKey, {
            auth: { flowType: 'pkce', storageKey: SESSION_KEY },
        }))
        .catch((error) => {
            client = undefined;
            throw error;
        });
    return client;
}
