import { useEffect } from 'react';
import { useAlbumId } from '../states/albumStore';
import { useCommentStore } from '../states/commentStore';
import { useAccount, useSyncStore } from '../states/syncStore';

/** Loads the comments of the open album, and looks for new ones when the user comes back to the app. */
export const useAlbumComments = () => {
    const albumId = useAlbumId();
    const account = useAccount();
    const userId = account?.isEnabled ? account.id : undefined;
    const isOnServer = useSyncStore(({ albums }) => !!albumId && !!albums[albumId]);

    useEffect(() => {
        const { load, clear } = useCommentStore.getState();
        if (!albumId || !userId || !isOnServer) {
            clear();
            return;
        }
        void load(albumId, userId);
        const refresh = () => {
            if (document.visibilityState === 'visible') void load(albumId, userId);
        };
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        return () => {
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
        };
    }, [albumId, isOnServer, userId]);
};
