import { useCallback, useEffect, useState } from 'react';
import type { AlbumComment } from '../comments/comments';
import {
    addSharedComment, deleteComment, editComment, isAccountEnabled, listSharedComments, type NewComment,
} from '../services/sync/serverApi';
import { hasStoredSession } from '../services/sync/supabaseClient';

export type SharedCommentsStatus = 'signed-out' | 'loading' | 'ready' | 'not-allowed' | 'failed';

/** Comments on a shared album. Does nothing until `isOn`, so that looking at an album needs no account. */
export const useSharedComments = (code: string, isOn: boolean) => {
    const [status, setStatus] = useState<SharedCommentsStatus>(() => (hasStoredSession() ? 'loading' : 'signed-out'));
    const [comments, setComments] = useState<AlbumComment[]>([]);

    const load = useCallback(async () => {
        if (!hasStoredSession()) {
            setStatus('signed-out');
            return;
        }
        try {
            if (!(await isAccountEnabled())) {
                // The session may have run out for good while asking.
                setStatus(hasStoredSession() ? 'not-allowed' : 'signed-out');
                return;
            }
            setComments(await listSharedComments(code));
            setStatus('ready');
        } catch (error) {
            console.error('Comments could not be loaded:', error);
            // Those on the screen are still worth reading.
            setStatus((current) => (hasStoredSession() ? (current === 'ready' ? current : 'failed') : 'signed-out'));
        }
    }, [code]);

    useEffect(() => {
        if (!isOn) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- only sets state after the server has answered
        void load();
        const refresh = () => {
            if (document.visibilityState === 'visible') void load();
        };
        document.addEventListener('visibilitychange', refresh);
        return () => document.removeEventListener('visibilitychange', refresh);
    }, [isOn, load]);

    /** All of these throw when the change was not saved. */
    const add = useCallback(async (comment: NewComment) => {
        if (!(await addSharedComment(code, comment))) throw new Error('The album is not shared any more');
        await load();
    }, [code, load]);
    const edit = useCallback(async (id: string, body: string) => {
        await editComment(id, body);
        await load();
    }, [load]);
    const remove = useCallback(async (id: string) => {
        await deleteComment(id);
        await load();
    }, [load]);

    return { status, comments, load, add, edit, remove };
};
