import React, { useEffect, useRef, useState } from 'react';
import { useVideoFrames, type VideoState } from '../hooks/useVideoFrames';
import { findPicture, frameTime, readLook } from '../services/videoFrames';
import { useImageVersion } from '../states/syncStore';
import type { ImagePageElement, VideoFrame } from '../types';
import { assetUrl } from '../utils/assets';

const DEFAULT_FPS = 30;
/** The exact frame is only looked up once the finger rests this long. */
const REST_MS = 120;

const MESSAGES: Record<Exclude<VideoState['status'], 'open'>, string> = {
    loading: 'Opening the video…',
    'signed-out': 'Sign in to choose another frame. The video is only on the server.',
    copying: 'The server is still copying the video. You can wait here, or come back later.',
    missing: 'This video is not on the server. Pick it in Google Photos again to choose a frame. This does not work for videos over 500 MB.',
    offline: "The video can't be reached right now. Trying again…",
};

const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;

interface VideoFramePickerProps {
    element: ImagePageElement;
    video: VideoFrame;
    /** After another frame has taken the place of the picture. */
    onChosen: () => void;
}

/** Drag through a video, or go one frame at a time, and use a frame for one picture on a page. */
export const VideoFramePicker: React.FC<VideoFramePickerProps> = ({ element, video, onChosen }) => {
    const fps = video.fps || DEFAULT_FPS;
    const { state, flipBook, choose } = useVideoFrames(element, video);
    const imageVersion = useImageVersion();
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    /** Where to go once the video has reached the last place. */
    const waitingRef = useRef<number | null>(null);
    const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const [frame, setFrame] = useState(() => Math.max(Math.floor((video.time ?? 0) * fps), 0));
    const [lastFrame, setLastFrame] = useState<number | null>(null);
    /** Whether the video shows exactly `frame`. */
    const [isExact, setIsExact] = useState(false);
    /** Whether a picture of the flip book covers the video. */
    const [isCovered, setIsCovered] = useState(false);
    const [taking, setTaking] = useState<'busy' | 'waiting' | null>(null);
    const [hasFailed, setHasFailed] = useState(false);
    useEffect(() => () => clearTimeout(restTimer.current), []);

    const seek = (seconds: number) => {
        const player = videoRef.current;
        if (!player) return;
        if (player.seeking) waitingRef.current = seconds;
        else player.currentTime = seconds;
    };

    const goTo = (target: number) => {
        if (lastFrame === null) return;
        const next = Math.min(Math.max(target, 0), lastFrame);
        if (next === frame) return;
        const seconds = frameTime(next, fps);
        setFrame(next);
        setIsExact(false);
        setHasFailed(false);
        clearTimeout(restTimer.current);
        // Single steps are quick enough without a picture, which is not of exactly this frame.
        const isStep = Math.abs(next - frame) === 1 && !isCovered;
        const picture = isStep ? null : findPicture(flipBook.current, seconds);
        const canvas = canvasRef.current;
        if (!picture || !canvas) {
            seek(seconds);
            return;
        }
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext('2d')!.drawImage(picture, 0, 0);
        setIsCovered(true);
        restTimer.current = setTimeout(() => seek(seconds), REST_MS);
    };

    const handleSeeked = () => {
        const player = videoRef.current;
        if (!player) return;
        const waiting = waitingRef.current;
        waitingRef.current = null;
        if (waiting !== null) {
            player.currentTime = waiting;
        } else if (Math.abs(player.currentTime - frameTime(frame, fps)) < 0.5 / fps) {
            setIsExact(true);
            setIsCovered(false);
        }
    };

    const handleLoaded = () => {
        const player = videoRef.current;
        if (!player) return;
        const last = Math.max(Math.floor(player.duration * fps) - 1, 0);
        const first = Math.min(frame, last);
        setLastFrame(last);
        setFrame(first);
        seek(frameTime(first, fps));
    };

    const take = async () => {
        if (state.status !== 'open' || !videoRef.current) return;
        setTaking('busy');
        setHasFailed(false);
        try {
            await choose(frame, fps, state.isSmall ? readLook(videoRef.current) : null, () => setTaking('waiting'));
            onChosen();
        } catch (error) {
            // Closing the picker also ends up here.
            console.warn('The frame was not taken:', error);
            setTaking(null);
            setHasFailed(true);
        }
    };

    const isOpen = state.status === 'open' && lastFrame !== null;
    const isLocked = !isOpen || taking !== null;
    let message = 'Drag to look for a moment.';
    if (state.status !== 'open') message = MESSAGES[state.status];
    else if (hasFailed) message = 'The frame could not be taken. Check your connection and try again.';
    else if (taking === 'waiting') message = 'The server is still copying the full video. Your frame comes right after that.';
    else if (lastFrame === null) message = MESSAGES.loading;

    return (
        <div className="frame-picker" data-testid="frame-picker">
            <div className="frame-picker-view">
                {state.status === 'open' && (
                    <video
                        ref={videoRef}
                        src={state.url}
                        crossOrigin="anonymous"
                        muted
                        playsInline
                        preload="auto"
                        onLoadedData={handleLoaded}
                        onSeeked={handleSeeked}
                        data-testid="frame-picker-video"
                    />
                )}
                <canvas ref={canvasRef} hidden={!isCovered} data-testid="frame-picker-cover" />
                {!isOpen && element.content.assetId && (
                    <img key={imageVersion} src={assetUrl(element.content.assetId, 'preview')} alt="" />
                )}
            </div>
            <input
                type="range"
                min={0}
                max={lastFrame ?? 0}
                step={1}
                value={frame}
                disabled={isLocked}
                aria-label="Frame"
                aria-valuetext={formatTime(frame / fps)}
                onChange={(event) => goTo(Number(event.target.value))}
                data-testid="frame-picker-slider"
            />
            <div className="frame-picker-steps">
                <button type="button" onClick={() => goTo(frame - 1)} disabled={isLocked || frame === 0} aria-label="Previous frame">‹</button>
                <span data-testid="frame-picker-time">{formatTime(frame / fps)}</span>
                <button type="button" onClick={() => goTo(frame + 1)} disabled={isLocked || frame === lastFrame} aria-label="Next frame">›</button>
                <button type="button" onClick={() => goTo(0)} disabled={isLocked || frame === 0}>First frame</button>
            </div>
            <p className={hasFailed ? 'frame-picker-error' : undefined} role="status" data-testid="frame-picker-message">{message}</p>
            <button
                type="button"
                className="frame-picker-use"
                onClick={() => void take()}
                disabled={isLocked || !isExact}
                data-testid="frame-picker-use"
            >
                {taking ? 'Getting the frame…' : 'Use this frame'}
            </button>
        </div>
    );
};
