import { getPageId, type PageSide } from '../utils/albumPages';
import { isImageElement, type ImagePageElement, type Spread } from '../types';

export const EMOJIS = ['❤️', '😍', '😂', '😄', '😮', '👍'] as const;

/** Ready-made comments. The editor offers a matching button for them. */
export const PHOTO_REQUESTS = {
    replace: 'Replace with another from the same occasion',
    remove: 'Remove this photo',
    crop: 'Crop it differently',
    bigger: 'Make it bigger',
} as const;
export const PAGE_REQUESTS = {
    'delete-page': 'Delete this page',
    crowded: 'Too crowded',
    layout: 'Try another layout',
    move: 'Move it earlier or later',
} as const;
export type CommentRequest = keyof typeof PHOTO_REQUESTS | keyof typeof PAGE_REQUESTS;

export interface AlbumComment {
    id: string;
    pageId: string;
    /** The frame of a photo. Null: the comment is about the page. */
    elementId: string | null;
    kind: 'text' | 'emoji';
    body: string;
    /** Unknown ones can come from a newer version of the app. */
    request: string | null;
    authorName: string;
    isMine: boolean;
    isDone: boolean;
    createdAt: number;
}

/** Everything that was said about one photo or one page. */
export interface CommentThread {
    /** ID of the element, or of the page. */
    key: string;
    /** 0-based. */
    pageIndex: number;
    pageId: string;
    /** Missing for comments on a page. */
    photo?: ImagePageElement;
    comments: AlbumComment[];
}

/** What a comment can be left on. */
export type CommentTarget = Omit<CommentThread, 'comments'>;

export const isOpenComment = ({ kind, isDone }: AlbumComment): boolean => kind === 'text' && !isDone;

export const describeTarget = ({ photo, pageIndex }: CommentTarget): string => (
    `${photo ? 'Photo on page' : 'Page'} ${pageIndex + 1}`
);

/** The photos and pages of a spread that can be commented on. */
export function getTargets(spread: Spread, spreadIndex: number): CommentTarget[] {
    const pages = (['left', 'right'] as PageSide[]).map((side, index): CommentTarget => {
        const pageId = getPageId(spread, side);
        return { key: pageId, pageId, pageIndex: spreadIndex * 2 + index };
    });
    const photos = spread.elements.filter(isImageElement).map((photo): CommentTarget => (
        { ...pages[photo.box.x1 + photo.box.x2 < 1 ? 0 : 1], key: photo.id, photo }
    ));
    return [...pages, ...photos];
}

/**
 * Finds where comments belong now. They follow a photo's frame and a page wherever they move. When
 * the frame is gone, they are shown on its page. `lost` are those whose page is gone as well.
 */
export function placeComments(spreads: Spread[], comments: AlbumComment[]): { threads: CommentThread[]; lost: AlbumComment[] } {
    if (comments.length === 0) return { threads: [], lost: [] };
    const targets = new Map(spreads.flatMap(getTargets).map((target) => [target.key, target]));
    const threads = new Map<string, CommentThread>();
    const lost: AlbumComment[] = [];
    for (const comment of comments) {
        const target = (comment.elementId && targets.get(comment.elementId)) || targets.get(comment.pageId);
        if (!target) {
            lost.push(comment);
            continue;
        }
        const thread = threads.get(target.key);
        if (thread) thread.comments.push(comment);
        else threads.set(target.key, { ...target, comments: [comment] });
    }
    return { threads: [...threads.values()].sort((a, b) => a.pageIndex - b.pageIndex), lost };
}
