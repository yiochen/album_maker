import React from 'react';
import type { ImagePageElement } from '../../types';
import { FRAME_SHAPES } from '../../utils/frameShape';
import { PropertySection } from '../common/PropertySection';

interface FrameShapeSectionProps {
    element: ImagePageElement;
    onUpdate: (updates: Partial<ImagePageElement>) => void;
}

const PREVIEW_RADIUS = { rounded: '6px', arch: '11px 11px 0 0', oval: '50%' };

export const FrameShapeSection: React.FC<FrameShapeSectionProps> = ({ element, onUpdate }) => (
    <PropertySection title="Shape">
        <div className="shadow-preset-grid" role="group" aria-label="Frame shape">
            {FRAME_SHAPES.map(({ id, label }) => (
                <button
                    key={label}
                    type="button"
                    className={`shadow-preset-button ${id === element.frameShape ? 'active' : ''}`}
                    aria-pressed={id === element.frameShape}
                    onClick={() => onUpdate({ frameShape: id })}
                    data-testid={`frame-shape-${id ?? 'square'}`}
                >
                    <span className="shadow-preset-swatch" style={{ borderRadius: id && PREVIEW_RADIUS[id] }} aria-hidden="true" />
                    <span className="shadow-preset-label">{label}</span>
                </button>
            ))}
        </div>
    </PropertySection>
);
