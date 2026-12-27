import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { SignInPrompt } from '../components/SignInPrompt';
import { isServerConfigured } from '../services/sync/supabaseClient';
import { useSyncStore } from '../states/syncStore';

const STORAGE_KEY = 'album-maker-stay-signed-out';

const wasAnswered = (): boolean => {
    try {
        return localStorage.getItem(STORAGE_KEY) !== null;
    } catch {
        return false;
    }
};

const rememberAnswer = (): void => {
    try {
        localStorage.setItem(STORAGE_KEY, '1');
    } catch (error) {
        // It is asked again next time.
        console.warn('The answer can not be remembered:', error);
    }
};

/**
 * Tells users who add photos without an account what that means, and offers to sign in. Asks until
 * they choose to go on without, once per device.
 */
export function useSignInPrompt(): { askFirst: (addPhotos: () => void) => void; prompt: React.ReactNode } {
    const [waiting, setWaiting] = useState<{ addPhotos: () => void } | null>(null);
    return {
        /** Calls `addPhotos` directly in a tap, now or after the question, so that it may open windows. */
        askFirst: (addPhotos) => {
            if (!isServerConfigured || useSyncStore.getState().account || wasAnswered()) addPhotos();
            else setWaiting({ addPhotos });
        },
        prompt: waiting && createPortal(
            <SignInPrompt
                onContinue={() => {
                    rememberAnswer();
                    setWaiting(null);
                    waiting.addPhotos();
                }}
                onClose={() => setWaiting(null)}
            />,
            document.body,
        ),
    };
}
