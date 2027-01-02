import React, { useState } from 'react';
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

/** Width or height of an element as a share of the page, which is also how boxes are stored. */
export const SizeSlider: React.FC<SizeSliderProps> = ({ element, dimension, onChange, onSlideStart, onSlideEnd, testId }) => {
    const range = getSizeRange(element, dimension);
    // The ends must not move under the finger.
    const [{ min, max }] = useState(range);
    const percent = Math.round(range.value * 100);
    return (
        <label className="m-slider">
            <span>{dimension === 'width' ? 'Width' : 'Height'}</span>
            <input
                type="range"
                min={Math.floor(min * 100)}
                max={Math.round(max * 100)}
                value={percent}
                onPointerDown={onSlideStart}
                onPointerUp={onSlideEnd}
                onPointerCancel={onSlideEnd}
                onChange={(e) => onChange(Number(e.target.value) / 100)}
                aria-valuetext={`${percent}% of the page`}
                data-testid={testId}
            />
            <output>{percent}%</output>
        </label>
    );
};
