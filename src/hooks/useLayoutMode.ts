import { useSyncExternalStore } from 'react';

type LayoutMode = 'mobile' | 'desktop';

/** Phones in either orientation. Tablets and touch laptops keep the desktop editor. */
const PHONE_QUERY = '(pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 500px)';
const OVERRIDE_KEY = 'layoutOverride';

/**
 * Opening any page with `?layout=mobile` or `?layout=desktop` forces that layout for the rest of
 * the browser tab, and `?layout=auto` clears it. Read once, before the first redirect drops the query.
 */
function readOverride(): LayoutMode | null {
    try {
        const requested = new URLSearchParams(window.location.search).get('layout');
        if (requested === 'auto') sessionStorage.removeItem(OVERRIDE_KEY);
        if (requested === 'mobile' || requested === 'desktop') sessionStorage.setItem(OVERRIDE_KEY, requested);
        const stored = sessionStorage.getItem(OVERRIDE_KEY);
        return stored === 'mobile' || stored === 'desktop' ? stored : null;
    } catch {
        return null; // Storage is blocked: use the automatic choice.
    }
}

const override = readOverride();
const phoneQuery = window.matchMedia(PHONE_QUERY);

const subscribe = (onChange: () => void) => {
    phoneQuery.addEventListener('change', onChange);
    return () => phoneQuery.removeEventListener('change', onChange);
};

/** Whether to show the phone layout (`src/mobile`) instead of the desktop editor. */
export const useIsMobileLayout = (): boolean =>
    useSyncExternalStore(subscribe, () => (override ? override === 'mobile' : phoneQuery.matches));
