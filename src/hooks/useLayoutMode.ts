import { useSyncExternalStore } from 'react';
import { isPhoneLayout, subscribeToLayout } from '../utils/layoutMode';

/** Whether to show the phone layout (`src/mobile`) instead of the desktop editor. */
export const useIsMobileLayout = (): boolean =>
    useSyncExternalStore(subscribeToLayout, isPhoneLayout);
