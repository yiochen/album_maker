import { useCallback, useEffect, useState } from 'react';
import { deleteServerExport, listServerExports } from '../services/sync/serverExport';
import type { ServerExport } from '../types/server';

const RUNNING_CHECK_MS = 2000;
/** The download links work for an hour. */
const IDLE_CHECK_MS = 30 * 60_000;

/** Exports of an album on the server, kept up to date while they are running. */
export function useServerExports(albumId: string | undefined, isEnabled: boolean) {
    const [exports, setExports] = useState<ServerExport[]>([]);
    /** Changes to ask the server again. */
    const [version, setVersion] = useState(0);

    useEffect(() => {
        if (!albumId || !isEnabled) return;
        let isStopped = false;
        let timer: ReturnType<typeof setTimeout>;
        const check = async () => {
            let delayMs = IDLE_CHECK_MS;
            try {
                const found = await listServerExports(albumId);
                if (isStopped) return;
                setExports(found);
                if (found.some(({ status }) => status === 'running')) delayMs = RUNNING_CHECK_MS;
            } catch (error) {
                console.warn('The exports could not be listed:', error);
                delayMs = RUNNING_CHECK_MS * 5;
            }
            if (!isStopped) timer = setTimeout(check, delayMs);
        };
        void check();
        // Timers stand still while a phone is asleep.
        const checkWhenVisible = () => {
            if (document.visibilityState === 'visible') setVersion((current) => current + 1);
        };
        document.addEventListener('visibilitychange', checkWhenVisible);
        return () => {
            isStopped = true;
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', checkWhenVisible);
        };
    }, [albumId, isEnabled, version]);

    const add = useCallback((created: ServerExport) => {
        setExports((current) => [created, ...current.filter(({ id }) => id !== created.id)]);
        setVersion((current) => current + 1);
    }, []);

    const remove = useCallback(async (id: string) => {
        await deleteServerExport(id);
        setExports((current) => current.filter((item) => item.id !== id));
    }, []);

    return { exports: isEnabled ? exports : [], add, remove };
}
