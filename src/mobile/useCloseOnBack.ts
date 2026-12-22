import { useEffect, useRef } from 'react';

interface CloseWatcher {
    onclose: (() => void) | null;
    destroy: () => void;
}

declare global {
    interface Window {
        /** Chrome 126 and later. Missing from TypeScript's DOM types. */
        CloseWatcher?: new () => CloseWatcher;
    }
}

/**
 * Lets Android's Back button or gesture close the component using this, instead of leaving the
 * page. The Escape key does the same. When several are open, the newest closes first.
 */
export const useCloseOnBack = (onClose: () => void) => {
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (window.CloseWatcher) {
            const watcher = new window.CloseWatcher();
            watcher.onclose = () => onCloseRef.current();
            return () => watcher.destroy();
        }
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCloseRef.current();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);
};
