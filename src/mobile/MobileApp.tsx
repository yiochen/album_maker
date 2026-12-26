import React, { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { LoadingScreen } from '../components/LoadingScreen';
import { useAlbumComments } from '../hooks/useAlbumComments';
import { useAutoSave } from '../hooks/useAutoSave';
import { useAlbumStore } from '../states/albumStore';
import { Toast } from './components/Toast';
import { useVisibleArea } from './useVisibleArea';
import './mobile.css';

/** Frame shared by every phone screen. It outlives navigation between them, so saving lives here. */
export const MobileApp: React.FC = () => {
    useAutoSave();
    useAlbumComments();
    const visibleArea = useVisibleArea();
    const hasAlbum = useAlbumStore((state) => !!state.album);

    // Stops pull-to-refresh and overscroll glow, which would fight with the page gestures.
    useEffect(() => {
        document.documentElement.classList.add('mobile-layout');
        return () => document.documentElement.classList.remove('mobile-layout');
    }, []);

    if (!hasAlbum) return <LoadingScreen message="No album is open" showSpinner={false} />;

    return (
        <div
            className={`m-app${visibleArea ? ' keyboard-open' : ''}`}
            style={visibleArea ? { height: visibleArea.height, transform: `translateY(${visibleArea.top}px)` } : undefined}
            data-testid="mobile-app"
        >
            <Outlet />
            <Toast />
        </div>
    );
};
