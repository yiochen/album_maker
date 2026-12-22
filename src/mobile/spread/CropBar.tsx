import React from 'react';
import { RotateCwIcon } from '../../components/icons/RotateCwIcon';
import { MAX_ZOOM, MIN_ZOOM } from './cropMath';
import type { CropEditing } from './useCrop';

interface CropBarProps {
    crop: CropEditing;
    onDone: () => void;
}

export const CropBar: React.FC<CropBarProps> = ({ crop, onDone }) => (
    <div className="m-crop-bar" data-testid="mobile-crop-bar">
        {crop.isLowRes && (
            <p className="m-hint" data-testid="mobile-crop-low-res">This photo may look blurry in print at this size.</p>
        )}
        <button type="button" className="m-icon-button" onClick={crop.rotate} aria-label="Rotate" data-testid="mobile-crop-rotate">
            <RotateCwIcon width="22" height="22" />
        </button>
        <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={crop.crop.zoom}
            aria-label="Zoom"
            onChange={(e) => crop.zoomTo(Number(e.target.value))}
            onPointerUp={crop.commit}
            onPointerCancel={crop.commit}
            onKeyUp={crop.commit}
            onBlur={crop.commit}
            data-testid="mobile-crop-zoom"
        />
        <button type="button" className="m-chip" onClick={crop.reset} data-testid="mobile-crop-reset">Reset</button>
        <button type="button" className="m-button" onClick={onDone} data-testid="mobile-crop-done">Done</button>
    </div>
);
