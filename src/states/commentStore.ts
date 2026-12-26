import { useMemo } from 'react';
import { create } from 'zustand';
import { isOpenComment, placeComments, type AlbumComment } from '../comments/comments';
import { listComments, setCommentDone } from '../services/sync/serverApi';
import { useAlbumSpreads } from './albumStore';

const HIDDEN_KEY = 'album-maker-comments-hidden';

interface CommentState {
    /** The album that `comments` belong to. */
    albumId: string | null;
    comments: AlbumComment[];
    areMarkersShown: boolean;
    /** Why the last change was not saved. */
    error: string | null;
    /** What the photo list puts first while a commented photo is replaced: a day as YYYY-MM-DD. */
    occasionDay: string | null;
    load: (albumId: string, userId: string) => Promise<void>;
    clear: () => void;
    setDone: (id: string, isDone: boolean) => Promise<void>;
    setMarkersShown: (areShown: boolean) => void;
    setOccasionDay: (day: string | null) => void;
}

/** Comments that others left on the open album. They are not part of it, so undo does not know them. */
export const useCommentStore = create<CommentState>((set, get) => ({
    albumId: null,
    comments: [],
    areMarkersShown: localStorage.getItem(HIDDEN_KEY) === null,
    error: null,
    occasionDay: null,
    load: async (albumId, userId) => {
        if (get().albumId !== albumId) set({ albumId, comments: [], error: null });
        try {
            const comments = await listComments(albumId, userId);
            if (get().albumId === albumId) set({ comments });
        } catch (error) {
            // Offline, or the server does not know comments yet. Editing works without them.
            console.warn('Comments could not be loaded:', error);
        }
    },
    clear: () => set({ albumId: null, comments: [], error: null, occasionDay: null }),
    setDone: async (id, isDone) => {
        const mark = (value: boolean) => set(({ comments }) => ({
            comments: comments.map((comment) => (comment.id === id ? { ...comment, isDone: value } : comment)),
        }));
        set({ error: null });
        mark(isDone);
        try {
            await setCommentDone(id, isDone);
        } catch (error) {
            console.error('A comment could not be marked:', error);
            mark(!isDone);
            set({ error: 'That was not saved. Please try again when you are online.' });
        }
    },
    setMarkersShown: (areMarkersShown) => {
        if (areMarkersShown) localStorage.removeItem(HIDDEN_KEY);
        else localStorage.setItem(HIDDEN_KEY, '1');
        set({ areMarkersShown });
    },
    setOccasionDay: (occasionDay) => set({ occasionDay }),
}));

/** Select whether anybody has left something on the open album */
export const useHasComments = () => useCommentStore((state) => state.comments.length > 0);

/** Select how many comments are not done yet */
export const useOpenCommentCount = () => useCommentStore((state) => state.comments.filter(isOpenComment).length);

/** Comments of the open album, at the places where they belong now */
export const usePlacedComments = () => {
    const comments = useCommentStore((state) => state.comments);
    const spreads = useAlbumSpreads();
    return useMemo(() => placeComments(spreads, comments), [comments, spreads]);
};
