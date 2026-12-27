import React, { useEffect, useRef, useState } from 'react';
import { canStoreAssets } from '../services/sync/assetApi';
import { createServerSession } from '../services/sync/googleImport';
import {
    copyVideo, deleteCopies, loadStill, measureFrames, takeFrame, waitForVideos,
    type CopyResult, type FrameResult, type StillResult,
} from '../services/sync/googleVideoTest';
import { useAccount, useSyncStore } from '../states/syncStore';
import type { TestVideo } from '../types/videoTest';

interface VideoResult {
    video: TestVideo;
    still?: StillResult;
    copy?: CopyResult;
    frames?: FrameResult;
    errors: string[];
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const buttonStyle: React.CSSProperties = { padding: '10px 16px', fontSize: 16 };

/** A first idea of the frame picker: drag, or go one frame at a time. */
const FramePicker: React.FC<{ url: string; duration: number; fps: number }> = ({ url, duration, fps }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    /** Where to go once the video has reached the last place. */
    const waiting = useRef<number | null>(null);
    const [time, setTime] = useState(0);
    const [picture, setPicture] = useState<{ url: string; text: string }>();
    const [error, setError] = useState('');

    const goTo = (target: number) => {
        const video = videoRef.current;
        if (!video) return;
        const next = Math.min(Math.max(target, 0), Math.max(duration - 1 / fps, 0));
        setTime(next);
        if (video.seeking) waiting.current = next;
        else video.currentTime = next;
    };
    const handleSeeked = () => {
        if (waiting.current === null || !videoRef.current) return;
        videoRef.current.currentTime = waiting.current;
        waiting.current = null;
    };
    const take = async () => {
        try {
            const video = videoRef.current!;
            const blob = await takeFrame(video);
            if (picture) URL.revokeObjectURL(picture.url);
            setPicture({ url: URL.createObjectURL(blob), text: `${video.videoWidth} x ${video.videoHeight}, ${Math.round(blob.size / 1024)} KB` });
            setError('');
        } catch (failure) {
            setError(describe(failure));
        }
    };

    return (
        <div>
            <video
                ref={videoRef} src={url} crossOrigin="anonymous" muted playsInline preload="auto" onSeeked={handleSeeked}
                style={{ width: '100%', maxHeight: '50vh', background: '#000' }} data-testid="video-player"
            />
            <input
                type="range" min={0} max={duration} step={1 / fps} value={time} aria-label="Frame"
                onChange={(event) => goTo(Number(event.target.value))} style={{ width: '100%', height: 40 }}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button type="button" style={buttonStyle} onClick={() => goTo(time - 1 / fps)} aria-label="Previous frame">‹</button>
                <span>{time.toFixed(2)} s</span>
                <button type="button" style={buttonStyle} onClick={() => goTo(time + 1 / fps)} aria-label="Next frame">›</button>
                <button type="button" style={buttonStyle} onClick={() => goTo(0)}>First frame</button>
                <button type="button" style={buttonStyle} onClick={() => void take()} data-testid="video-take">Use this frame</button>
            </div>
            {error && <div style={{ color: '#b00020' }}>Problem: {error}</div>}
            {picture && (
                <div data-testid="video-picture">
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

const ResultView: React.FC<{ result: VideoResult; index: number }> = ({ result: { video, still, copy, frames, errors }, index }) => (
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
        {errors.map((error) => <div key={error} style={{ color: '#b00020' }}>Problem: {error}</div>)}
        <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
            {still && <Picture title="Google's still" url={still.url} />}
            {frames && <Picture title="Real first frame" url={frames.firstFrameUrl} />}
        </div>
        {copy && frames && <FramePicker url={copy.url} duration={frames.duration} fps={frames.fps} />}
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
            setResults(videos.map((video) => ({ video, errors: [] })));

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
                const copy = await attempt(() => copyVideo(index, video));
                update({ copy });
                if (!copy) continue;
                say('looking at its frames.');
                update({ frames: await attempt(() => measureFrames(copy.url, video.fps, still)) });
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
