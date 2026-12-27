import React, { useEffect, useRef, useState } from 'react';
import { canStoreAssets } from '../services/sync/assetApi';
import { createServerSession } from '../services/sync/googleImport';
import {
    closeFlipBook, copyVideo, deleteCopies, loadCopy, loadSmall, loadStill, makeFlipBook, matchFrames, measureFrames, readSmall,
    takeFullFrame, waitForVideos,
    type CopyResult, type FlipBook, type FrameResult, type StillResult,
} from '../services/sync/googleVideoTest';
import { useAccount, useSyncStore } from '../states/syncStore';
import type { TestVideo, VideoVersion } from '../types/videoTest';

interface VideoResult {
    video: TestVideo;
    still?: StillResult;
    copy?: CopyResult;
    frames?: FrameResult;
    /** What came of asking for small versions, in words. */
    smallNotes: string[];
    /** The small version that the frame picker uses, completely on this device. */
    smallUrl?: string;
    smallFrames?: FrameResult;
    matches?: (number | null)[];
    flipBook?: FlipBook;
    errors: string[];
}

/** The exact frame is only looked up once the finger rests this long. */
const REST_MS = 120;

/** Asked for one after the other, until one works. */
const SMALL_VERSIONS: VideoVersion[] = ['m18', 'm22'];

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const buttonStyle: React.CSSProperties = { padding: '10px 16px', fontSize: 16 };

/** A first idea of the frame picker: drag, or go one frame at a time. The chosen frame comes from the full version. */
const FramePicker: React.FC<{
    url: string; fullUrl: string; duration: number; fps: number; id: string;
    /** Shown while dragging, because the video is too slow for that. */
    flipBook?: FlipBook;
}> = ({ url, fullUrl, duration, fps, id, flipBook }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    /** Where to go once the video has reached the last place. */
    const waiting = useRef<number | null>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    /** Whether a picture of the flip book covers the video. */
    const [isCovered, setIsCovered] = useState(false);
    const [frame, setFrame] = useState(0);
    const [picture, setPicture] = useState<{ url: string; text: string }>();
    const [isTaking, setIsTaking] = useState(false);
    const [error, setError] = useState('');
    const lastFrame = Math.max(Math.floor(duration * fps) - 1, 0);
    /** The middle of a frame, so that rounding never leads to its neighbor. */
    const time = (frame + 0.5) / fps;

    const goTo = (target: number) => {
        const video = videoRef.current;
        if (!video) return;
        const nextFrame = Math.min(Math.max(target, 0), lastFrame);
        const next = (nextFrame + 0.5) / fps;
        setFrame(nextFrame);
        const seekTo = () => {
            if (video.seeking) waiting.current = next;
            else video.currentTime = next;
        };
        if (!flipBook) {
            seekTo();
            return;
        }
        // Single steps are quick enough without a picture, which is not of exactly this frame.
        if (Math.abs(nextFrame - frame) > 1 || isCovered) {
            const { bitmap } = flipBook.pictures.reduce((best, picture) => (
                Math.abs(picture.seconds - next) < Math.abs(best.seconds - next) ? picture : best
            ));
            const canvas = canvasRef.current!;
            if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
            if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
            canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
            setIsCovered(true);
        }
        clearTimeout(restTimer.current);
        restTimer.current = setTimeout(seekTo, REST_MS);
    };
    useEffect(() => () => clearTimeout(restTimer.current), []);
    const handleSeeked = () => {
        const video = videoRef.current;
        if (!video) return;
        if (waiting.current !== null) {
            video.currentTime = waiting.current;
            waiting.current = null;
        } else if (Math.abs(video.currentTime - time) < 0.5 / fps) {
            setIsCovered(false);
        }
    };
    const take = async () => {
        setIsTaking(true);
        try {
            const target = url === fullUrl ? undefined : readSmall(videoRef.current!);
            const { blob, width, height, offset, ms } = await takeFullFrame(fullUrl, frame, fps, target);
            if (picture) URL.revokeObjectURL(picture.url);
            setPicture({ url: URL.createObjectURL(blob), text: `${width} x ${height}, ${Math.round(blob.size / 1024)} KB, in ${seconds(ms)}${offset ? `, moved by ${offset} frames` : ''}` });
            setError('');
        } catch (failure) {
            setError(describe(failure));
        } finally {
            setIsTaking(false);
        }
    };

    return (
        <div>
            <div style={{ position: 'relative' }}>
                <video
                    ref={videoRef} src={url} crossOrigin="anonymous" muted playsInline preload="auto" onSeeked={handleSeeked}
                    style={{ width: '100%', maxHeight: '50vh', background: '#000', display: 'block' }} data-testid={`${id}-player`}
                />
                <canvas
                    ref={canvasRef} data-testid={`${id}-cover`}
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000', visibility: isCovered ? 'visible' : 'hidden' }}
                />
            </div>
            <input
                type="range" min={0} max={lastFrame} step={1} value={frame} aria-label="Frame"
                onChange={(event) => goTo(Number(event.target.value))} style={{ width: '100%', height: 40 }}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button type="button" style={buttonStyle} onClick={() => goTo(frame - 1)} aria-label="Previous frame">‹</button>
                <span>{time.toFixed(2)} s</span>
                <button type="button" style={buttonStyle} onClick={() => goTo(frame + 1)} aria-label="Next frame">›</button>
                <button type="button" style={buttonStyle} onClick={() => goTo(0)}>First frame</button>
                <button type="button" style={buttonStyle} onClick={() => void take()} disabled={isTaking || isCovered} data-testid={`${id}-take`}>{isTaking ? 'Getting it…' : 'Use this frame'}</button>
            </div>
            {error && <div style={{ color: '#b00020' }}>Problem: {error}</div>}
            {picture && (
                <div data-testid={`${id}-picture`}>
                    Your picture: <b>{picture.text}</b>
                    <img src={picture.url} alt="Chosen frame" style={{ width: '100%', display: 'block' }} />
                </div>
            )}
        </div>
    );
};

const Picture: React.FC<{ title: string; url: string }> = ({ title, url }) => (
    <figure style={{ margin: 0, flex: 1, minWidth: 0 }}>
        <img src={url} alt={title} style={{ width: '100%', display: 'block' }} />
        <figcaption>{title}</figcaption>
    </figure>
);

const ResultView: React.FC<{ result: VideoResult; index: number }> = ({
    result: { video, still, copy, frames, smallNotes, smallUrl, smallFrames, matches, flipBook, errors }, index,
}) => (
    <section style={{ marginBottom: 32, borderTop: '1px solid #ccc', paddingTop: 12 }} data-testid={`video-${index}`}>
        <h2 style={{ fontSize: 17, margin: 0, overflowWrap: 'anywhere' }}>{index + 1}. {video.filename}</h2>
        <div>Original: <b>{video.width ?? '?'} x {video.height ?? '?'}</b>, {video.fps ? `${Math.round(video.fps)} frames/s` : 'frames/s unknown'}, {video.processingStatus ?? 'status unknown'}</div>
        {still && <div>Google&apos;s still: <b>{still.width} x {still.height}</b>, in {seconds(still.ms)}</div>}
        {copy && <div>Copied: <b>{megabytes(copy.bytes)}</b> in <b>{seconds(copy.ms)}</b>, {copy.mimeType}</div>}
        {frames && (
            <>
                <div>Google&apos;s video: <b>{frames.width} x {frames.height}</b>, {frames.duration.toFixed(1)} s long</div>
                <div>Opened in <b>{seconds(frames.openMs)}</b>. Next frame: <b>{Math.round(frames.stepMs)} ms</b>. Jump: <b>{Math.round(frames.jumpMs)} ms</b></div>
                {frames.firstDifference !== null && (
                    <div>
                        Still and first frame differ by <b>{frames.firstDifference.toFixed(1)}%</b>.
                        {' '}Closest: <b>{frames.closestSeconds!.toFixed(1)} s</b> ({frames.closestDifference!.toFixed(1)}%)
                    </div>
                )}
            </>
        )}
        {smallNotes.map((note) => <div key={note}>{note}</div>)}
        {smallFrames && (
            <div>
                Small video: <b>{smallFrames.width} x {smallFrames.height}</b>, {smallFrames.duration.toFixed(1)} s long.
                {' '}Next frame: <b>{Math.round(smallFrames.stepMs)} ms</b>. Jump: <b>{Math.round(smallFrames.jumpMs)} ms</b>
            </div>
        )}
        {matches && <div>Frames off, small against full: <b>{matches.map((offset) => offset ?? '?').join(', ')}</b> (0 is right, ? is too still to tell)</div>}
        {flipBook && <div>Flip book: <b>{flipBook.pictures.length} pictures</b> in <b>{seconds(flipBook.ms)}</b></div>}
        {errors.map((error) => <div key={error} style={{ color: '#b00020' }}>Problem: {error}</div>)}
        <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
            {still && <Picture title="Google's still" url={still.url} />}
            {frames && <Picture title="Real first frame" url={frames.firstFrameUrl} />}
        </div>
        {copy && frames && smallUrl && smallFrames && (
            <>
                <h3 style={{ fontSize: 15, margin: '12px 0 4px' }}>New: drag through the {flipBook ? 'flip book' : 'small video'}</h3>
                <FramePicker url={smallUrl} fullUrl={copy.url} duration={smallFrames.duration} fps={frames.fps} id="new" flipBook={flipBook} />
            </>
        )}
        {copy && frames && (
            <details style={{ marginTop: 12 }}>
                <summary>Old: drag through the full video</summary>
                <FramePicker url={copy.url} fullUrl={copy.url} duration={frames.duration} fps={frames.fps} id="old" />
            </details>
        )}
    </section>
);

/** Only for the video test on a deploy preview. It has no link in the app. */
export const VideoTestPage: React.FC = () => {
    const account = useAccount();
    const access = useSyncStore((state) => state.googlePhotos);
    const [message, setMessage] = useState('');
    const [isRunning, setIsRunning] = useState(false);
    const [results, setResults] = useState<VideoResult[]>([]);

    useEffect(() => {
        if (account) canStoreAssets().catch((error) => setMessage(`The server can't be reached: ${describe(error)}`));
    }, [account]);

    const start = async () => {
        // Has to happen before anything asynchronous, or the browser blocks it.
        const picker = window.open('about:blank', 'google-photos-picker', 'popup,width=1280,height=900');
        if (!picker) {
            setMessage('The browser blocked the Google Photos window. Allow pop-ups and try again.');
            return;
        }
        setIsRunning(true);
        results.forEach(({ flipBook }) => flipBook && closeFlipBook(flipBook));
        setResults([]);
        try {
            const session = await createServerSession();
            if (!session.id || !session.pickerUri) throw new Error('Google gave no picker');
            picker.location.href = `${session.pickerUri}/autoclose`;
            setMessage('Pick up to 3 videos in Google Photos, then come back here.');
            const { token, videos } = await waitForVideos(session.id);
            if (videos.length === 0) {
                setMessage('There was no video among what you picked. Try again.');
                return;
            }
            setResults(videos.map((video) => ({ video, smallNotes: [], errors: [] })));

            for (const [index, video] of videos.entries()) {
                const update = (change: Partial<VideoResult>) => setResults((current) => (
                    current.map((result, at) => (at === index ? { ...result, ...change } : result))
                ));
                const say = (text: string) => setMessage(`Video ${index + 1} of ${videos.length}: ${text} Keep this page open.`);
                const errors: string[] = [];
                const attempt = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
                    try {
                        return await work();
                    } catch (error) {
                        errors.push(describe(error));
                        update({ errors: [...errors] });
                        return undefined;
                    }
                };
                say("getting Google's still.");
                const still = await attempt(() => loadStill(token, video));
                update({ still });
                say('the server is copying it. Long videos take a while.');
                const copy = await attempt(() => copyVideo(index, video, 'dv'));
                update({ copy });

                say("trying Google's small versions.");
                const smallNotes: string[] = [];
                const note = (text: string) => {
                    smallNotes.push(text);
                    update({ smallNotes: [...smallNotes] });
                };
                let smallUrl: string | undefined;
                for (const version of SMALL_VERSIONS) {
                    try {
                        const small = await loadSmall(token, video, version);
                        note(`Small (${version}) straight to the phone: ${megabytes(small.bytes)} in ${seconds(small.ms)}`);
                        smallUrl = small.url;
                    } catch (error) {
                        note(`Small (${version}) straight to the phone: no. ${describe(error)}`);
                    }
                    try {
                        const smallCopy = await copyVideo(index, video, version);
                        const loaded = await loadCopy(smallCopy);
                        note(`Small (${version}) through our server: ${megabytes(smallCopy.bytes)}, copied in ${seconds(smallCopy.ms)}, then loaded in ${seconds(loaded.ms)}`);
                        if (smallUrl) URL.revokeObjectURL(loaded.url);
                        else smallUrl = loaded.url;
                    } catch (error) {
                        note(`Small (${version}) through our server: no. ${describe(error)}`);
                    }
                    if (smallUrl) break;
                }
                if (!copy) continue;
                say('looking at its frames.');
                const frames = await attempt(() => measureFrames(copy.url, video.fps, still));
                update({ frames });
                if (!smallUrl || !frames) continue;
                const url = smallUrl;
                update({ smallUrl, smallFrames: await attempt(() => measureFrames(url, video.fps, undefined)) });
                say('comparing the small video with the full one.');
                update({ matches: await attempt(() => matchFrames(copy.url, url, frames.fps)) });
                say('making the flip book.');
                update({ flipBook: await attempt(() => makeFlipBook(url)) });
            }
            setMessage('Done. Please send a screenshot of the numbers, then try choosing a frame below.');
        } catch (error) {
            picker.close();
            setMessage(`It stopped: ${describe(error)}`);
        } finally {
            setIsRunning(false);
        }
    };

    const remove = async () => {
        try {
            await deleteCopies();
            setResults([]);
            setMessage('The copies of the videos are deleted.');
        } catch (error) {
            setMessage(`They were not deleted: ${describe(error)}`);
        }
    };

    const isReady = access === 'connected';
    const hint = !account ? 'Please sign in first: open the app, sign in, then come back to this page.'
        : access === null ? 'Checking the access to Google Photos…'
        : !isReady ? 'Google Photos is not connected for this account. Connect it on the test site first, then reload this page.'
        : 'Pick up to 3 short videos, under a minute each. One in 4K would help. Nothing is added to your albums.';

    return (
        <main style={{ position: 'fixed', inset: 0, overflowY: 'auto', padding: 16, background: '#fff', color: '#222', lineHeight: 1.5 }}>
            <h1 style={{ fontSize: 22 }}>Google Photos video test</h1>
            <p>{hint}</p>
            {!account && <p><a href="/">Open the app</a></p>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={buttonStyle} onClick={() => void start()} disabled={!isReady || isRunning} data-testid="video-start">
                    Pick videos and start
                </button>
                <button type="button" style={buttonStyle} onClick={() => void remove()} disabled={!isReady || isRunning} data-testid="video-delete">
                    Delete the copies
                </button>
            </div>
            <p role="status" data-testid="video-message"><b>{message}</b></p>
            {results.map((result, index) => <ResultView key={result.video.id} result={result} index={index} />)}
        </main>
    );
};
