import React, { useState } from 'react';
import { useAlbumSettings } from '../../states/albumStore';
import type { PageElement } from '../../types';
import { getSizeRange, type Dimension } from './boxSize';

interface SizeSliderProps {
    element: PageElement;
    dimension: Dimension;
    /** As a share of the page. */
    onChange: (pageShare: number) => void;
    onSlideStart?: () => void;
    onSlideEnd?: () => void;
    testId: string;
}

/** Width or height of an element, shown as it will be in print. */
export const SizeSlider: React.FC<SizeSliderProps> = ({ element, dimension, onChange, onSlideStart, onSlideEnd, testId }) => {
    const settings = useAlbumSettings();
    const range = getSizeRange(element, dimension);
    // The ends must not move under the finger.
    const [{ min, max }] = useState(range);
    if (!settings) return null;
    const pageSize = dimension === 'width' ? settings.pageWidth : settings.pageHeight;
    const size = `${Math.round(range.value * pageSize * 10) / 10} ${settings.unit === 'cm' ? 'cm' : 'in'}`;
    return (
        <label className="m-slider">
            <span>{dimension === 'width' ? 'Width' : 'Height'}</span>
            <input
                type="range"
                min={Math.floor(min * 100)}
                max={Math.round(max * 100)}
                value={Math.round(range.value * 100)}
                onPointerDown={onSlideStart}
                onPointerUp={onSlideEnd}
                onPointerCancel={onSlideEnd}
                onChange={(e) => onChange(Number(e.target.value) / 100)}
                aria-valuetext={size}
                data-testid={testId}
            />
            <output>{size}</output>
        </label>
    );
};
