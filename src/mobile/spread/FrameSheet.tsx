import React from 'react';
import { VideoFramePicker } from '../../components/VideoFramePicker';
import type { ImagePageElement, VideoFrame } from '../../types';
import { BottomSheet } from '../components/BottomSheet';

interface FrameSheetProps {
    element: ImagePageElement;
    video: VideoFrame;
    onChosen: () => void;
    onClose: () => void;
}

/** Chooses which moment of a video one picture shows. */
export const FrameSheet: React.FC<FrameSheetProps> = ({ element, video, onChosen, onClose }) => (
    <BottomSheet title="Choose a frame" subtitle="Only changes this picture" onClose={onClose} closeLabel="Cancel" testId="mobile-frame-sheet">
        <VideoFramePicker element={element} video={video} onChosen={onChosen} />
    </BottomSheet>
);
