import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CommentMarkers } from '../comments/CommentMarkers';
import { getTargets, placeComments } from '../comments/comments';
import { ArrowLeftIcon } from '../components/icons/ArrowLeftIcon';
import { ArrowRightIcon } from '../components/icons/ArrowRightIcon';
import { useElementSize } from '../mobile/useElementSize';
import { hasStoredSession, isServerConfigured } from '../services/sync/supabaseClient';
import type { SharedAlbum } from '../types/server';
import { CommentSignIn } from './CommentSignIn';
import { SharedCommentPanel } from './SharedCommentPanel';
import { SharedSpread } from './SharedSpread';
import { finishSignIn, forgetSignInReturn, getSignInReturn, isReturningFromSignIn, type SignInReturn } from './shareSignIn';
import { useSharedAlbum } from './useSharedAlbum';
import { useSharedComments } from './useSharedComments';
import '../index.css';
import './share.css';

const MARGIN_PX = 12;
const GAP_PX = 24;
/** Spreads this far from the open one are drawn ahead. The others would take up too much memory. */
const DRAW_AHEAD = 2;

interface AlbumViewProps {
    code: string;
    /** Set right after signing in. */
    signInReturn: SignInReturn | null;
    album: SharedAlbum;
    loadPhoto: (assetId: string) => Promise<Blob | null>;
}

/** Swipes through single pages on a phone held upright, and through spreads everywhere else. */
const AlbumView: React.FC<AlbumViewProps> = ({ code, signInReturn, album, loadPhoto }) => {
    const { settings, spreads } = album;
    const { ref: stageRef, size } = useElementSize();
    const [scroller, setScroller] = useState<HTMLElement | null>(null);
    const [chosenView, setChosenView] = useState<'page' | 'spread' | null>(null);
    const isPortrait = !!size && size.width < size.height;
    const isPageView = (chosenView ?? (isPortrait ? 'page' : 'spread')) === 'page';
    /** Position of the open page, counted in pages. The left one in the spread view. */
    const [openPage, setOpenPage] = useState(() => Math.min(signInReturn?.pageIndex ?? 0, spreads.length * 2 - 1));
    const openPageRef = useRef(openPage);

    // Somebody who has signed in before sees the comments right away.
    const [isCommenting, setIsCommenting] = useState(() => isServerConfigured && (!!signInReturn || hasStoredSession()));
    const [isSignInShown, setIsSignInShown] = useState(!!signInReturn);
    const comments = useSharedComments(code, isCommenting);
    const canComment = isCommenting && comments.status === 'ready';
    const { threads } = useMemo(() => placeComments(spreads, comments.comments), [spreads, comments.comments]);
    const [targetKey, setTargetKey] = useState<string | null>(null);
    const target = useMemo(() => (
        targetKey ? spreads.flatMap(getTargets).find(({ key }) => key === targetKey) : undefined
    ), [spreads, targetKey]);
    const closePanel = useCallback(() => setTargetKey(null), []);
    const toggleCommenting = () => {
        const isOn = !(isCommenting && (canComment || isSignInShown));
        setIsCommenting(isOn);
        setIsSignInShown(isOn);
        setTargetKey(null);
    };
    const closeSignIn = useCallback(() => {
        setIsSignInShown(false);
        setIsCommenting(false);
    }, []);

    const pagesPerView = isPageView ? 1 : 2;
    const viewCount = (spreads.length * 2) / pagesPerView;
    const pageWidth = size ? Math.floor(Math.min(
        (size.width - 2 * MARGIN_PX) / pagesPerView,
        (size.height - 2 * MARGIN_PX) * (settings.pageWidth / settings.pageHeight),
    )) : 0;
    const spreadWidth = pageWidth * 2;
    const view = Math.min(Math.floor(openPage / pagesPerView), viewCount - 1);

    /** How far to scroll until a view is in the middle. */
    const getScrollLeft = useCallback((index: number) => {
        const spreadIndex = Math.floor((index * pagesPerView) / 2);
        const isRightPage = isPageView && index % 2 === 1;
        return spreadIndex * (spreadWidth + GAP_PX) + (isRightPage ? pageWidth : 0);
    }, [isPageView, pagesPerView, pageWidth, spreadWidth]);

    // Turning the phone or changing the view keeps the page.
    useLayoutEffect(() => {
        if (!scroller || !pageWidth) return;
        scroller.scrollTo({ left: getScrollLeft(Math.floor(openPageRef.current / pagesPerView)), behavior: 'instant' });
    }, [scroller, pageWidth, pagesPerView, getScrollLeft]);

    const handleScroll = () => {
        if (!scroller || !pageWidth) return;
        let nearest = 0;
        for (let index = 1; index < viewCount; index++) {
            const isNearer = Math.abs(getScrollLeft(index) - scroller.scrollLeft) < Math.abs(getScrollLeft(nearest) - scroller.scrollLeft);
            if (isNearer) nearest = index;
        }
        openPageRef.current = nearest * pagesPerView;
        setOpenPage(nearest * pagesPerView);
    };

    const goTo = useCallback((index: number) => {
        if (index < 0 || index >= viewCount) return;
        scroller?.scrollTo({ left: getScrollLeft(index), behavior: 'smooth' });
    }, [scroller, viewCount, getScrollLeft]);

    useEffect(() => {
        const handleKey = (e: KeyboardEvent) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            // The arrow keys belong to the text while a comment is written.
            if (e.target instanceof HTMLTextAreaElement) return;
            if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            goTo(view + step);
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [goTo, view]);

    const pageCount = spreads.length * 2;
    const first = view * pagesPerView + 1;
    const openSpreadIndex = Math.floor((first - 1) / 2);
    return (
        <>
        <div className="shared-album">
            <header>
                <h1 data-testid="shared-album-name">{album.name}</h1>
                {isServerConfigured && (
                    <button type="button" className="shared-comment-toggle" aria-pressed={isCommenting} onClick={toggleCommenting} data-testid="shared-comment-toggle">
                        💬 Comment
                    </button>
                )}
                <button type="button" onClick={() => setChosenView(isPageView ? 'spread' : 'page')} data-testid="shared-view-toggle">
                    {isPageView ? 'Both pages' : 'Single page'}
                </button>
            </header>
            <main ref={stageRef}>
                <div
                    ref={setScroller}
                    className="shared-pages"
                    onScroll={handleScroll}
                    style={{ '--view-width': `${pageWidth * pagesPerView}px`, gap: GAP_PX } as React.CSSProperties}
                    data-testid="shared-pages"
                >
                    {pageWidth > 0 && spreads.map((spread, index) => (
                        <div
                            key={spread.id}
                            className="shared-spread"
                            style={{ width: spreadWidth, height: (pageWidth * settings.pageHeight) / settings.pageWidth }}
                            data-testid="shared-spread"
                        >
                            {Math.abs(index - openSpreadIndex) <= DRAW_AHEAD && (
                                <SharedSpread
                                    spread={spread}
                                    settings={settings}
                                    width={spreadWidth}
                                    loadPhoto={loadPhoto}
                                    label={`Pages ${index * 2 + 1} and ${index * 2 + 2}`}
                                />
                            )}
                            <div className="book-fold" />
                            {canComment && getTargets(spread, index).map(({ key, photo, pageIndex }) => photo && (
                                <button
                                    key={key}
                                    type="button"
                                    className="shared-photo-target"
                                    style={{
                                        left: `${photo.box.x1 * 100}%`,
                                        top: `${photo.box.y1 * 100}%`,
                                        width: `${(photo.box.x2 - photo.box.x1) * 100}%`,
                                        height: `${(photo.box.y2 - photo.box.y1) * 100}%`,
                                        transform: photo.rotation ? `rotate(${photo.rotation}deg)` : undefined,
                                    }}
                                    onClick={() => setTargetKey(key)}
                                    aria-label={`Comment on a photo on page ${pageIndex + 1}`}
                                    data-testid="shared-photo"
                                />
                            ))}
                            {canComment && (
                                <CommentMarkers
                                    threads={threads.filter(({ pageIndex }) => Math.floor(pageIndex / 2) === index)}
                                    onOpen={setTargetKey}
                                />
                            )}
                            {/* Where swiping stops */}
                            {isPageView ? <><i /><i /></> : <i />}
                        </div>
                    ))}
                </div>
            </main>
            {canComment && (
                <div className="shared-comment-bar">
                    <span>Tap a photo, or</span>
                    {getTargets(spreads[openSpreadIndex], openSpreadIndex)
                        .filter(({ photo, pageIndex }) => !photo && (!isPageView || pageIndex === first - 1))
                        .map(({ key, pageIndex }) => (
                            <button key={key} type="button" onClick={() => setTargetKey(key)} data-testid="shared-comment-page">
                                Comment on page {pageIndex + 1}
                            </button>
                        ))}
                </div>
            )}
            <footer>
                <button type="button" onClick={() => goTo(view - 1)} disabled={view === 0} aria-label="Previous" data-testid="shared-previous">
                    <ArrowLeftIcon width="20" height="20" />
                </button>
                <span aria-live="polite" data-testid="shared-position">
                    {isPageView ? `Page ${first} of ${pageCount}` : `Pages ${first}–${first + 1} of ${pageCount}`}
                </span>
                <button type="button" onClick={() => goTo(view + 1)} disabled={view === viewCount - 1} aria-label="Next" data-testid="shared-next">
                    <ArrowRightIcon width="20" height="20" />
                </button>
            </footer>
        </div>
        {canComment && target && (
            <SharedCommentPanel
                key={target.key}
                target={target}
                comments={threads.find(({ key }) => key === target.key)?.comments ?? []}
                onAdd={comments.add}
                onEdit={comments.edit}
                onRemove={comments.remove}
                onClose={closePanel}
            />
        )}
        {isCommenting && isSignInShown && comments.status !== 'ready' && (
            <CommentSignIn
                code={code}
                pageIndex={openPage}
                status={comments.status}
                hasFailed={signInReturn?.hasFailed ?? false}
                onRetry={() => void comments.load()}
                onClose={closeSignIn}
            />
        )}
        </>
    );
};

const SharedAlbumPage: React.FC<{ code: string }> = ({ code }) => {
    const { state, loadPhoto, retry } = useSharedAlbum(code);
    const name = state.status === 'ready' ? state.album.name : null;
    const [signInReturn] = useState(() => getSignInReturn(code));
    useEffect(() => {
        if (state.status === 'ready') forgetSignInReturn();
    }, [state.status]);
    useEffect(() => {
        document.title = name ?? 'Photo album';
    }, [name]);

    if (state.status === 'ready' && state.album.spreads.length > 0) {
        return <AlbumView code={code} signInReturn={signInReturn} album={state.album} loadPhoto={loadPhoto} />;
    }
    return (
        <div className="shared-message" data-testid="shared-message">
            {state.status === 'loading' && <p>Opening the album…</p>}
            {state.status === 'ready' && <p>This album has no pages yet.</p>}
            {state.status === 'gone' && (
                <p>This link does not work. Maybe the album is not shared any more, or a part of the link is missing.</p>
            )}
            {state.status === 'failed' && (
                <>
                    <p>The album can’t be loaded right now.</p>
                    <button type="button" className="btn btn-primary" onClick={retry}>Try again</button>
                </>
            )}
        </div>
    );
};

let signInEnd: Promise<void> | undefined;

/** Shows a shared album to anybody who has its link. Only commenting needs an account. */
const SharePage: React.FC = () => {
    const [code, setCode] = useState(() => window.location.hash.slice(1));
    useEffect(() => {
        // Opening another link in the same tab does not load the page again.
        const update = () => setCode(window.location.hash.slice(1));
        window.addEventListener('hashchange', update);
        return () => window.removeEventListener('hashchange', update);
    }, []);
    useEffect(() => {
        if (isReturningFromSignIn) signInEnd ??= finishSignIn();
    }, []);
    if (isReturningFromSignIn) return <div className="shared-message"><p>Signing in…</p></div>;
    return <SharedAlbumPage key={code} code={code} />;
};

export default SharePage;
