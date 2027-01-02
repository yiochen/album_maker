import React, { useRef } from 'react';
import { useUpdateElement } from '../../states/albumStore';
import type { ImagePageElement } from '../../types';
import { FRAME_SHAPES } from '../../utils/frameShape';
import { getImageBorder } from '../../utils/propertyUtils';
import { ELEMENT_SHADOW_PRESETS, getShadowPreset, getShadowPresetCss } from '../../utils/shadowPresets';
import { BottomSheet } from '../components/BottomSheet';
import { Swatches } from '../components/Swatches';
import { resizeBox, type Dimension } from './boxSize';
import { SizeSlider } from './SizeSlider';

const BORDER_COLORS = ['#ffffff', '#111111', '#f3ead8', '#9fb39a', '#c8735a'];
const MAX_BORDER_PT = 18;
/** Width of a border that is turned on by picking its color. */
const INITIAL_BORDER_PT = 6;
const SHADOW_CHOICES = [{ id: undefined, label: 'None' }, ...ELEMENT_SHADOW_PRESETS];

interface StyleSheetProps {
    spreadId: string;
    element: ImagePageElement;
    onApplyToPage: () => void;
    onClose: () => void;
}

/** Size, shape, shadow and border of one photo. Changes show on the page at once. */
export const StyleSheet: React.FC<StyleSheetProps> = ({ spreadId, element, onApplyToPage, onClose }) => {
    const updateElement = useUpdateElement();
    const border = getImageBorder(element.content);
    const shadowId = getShadowPreset(element.shadowPreset)?.id;
    // Updates with the same group merge into one undo step.
    const slideGroupRef = useRef<string | undefined>(undefined);

    /** What a slide started from, so that sliding back changes nothing. */
    const slideFromRef = useRef<ImagePageElement | null>(null);

    const renderSize = (dimension: Dimension) => (
        <SizeSlider
            element={element}
            dimension={dimension}
            onChange={(pageShare) => {
                const box = resizeBox(slideFromRef.current ?? element, dimension, pageShare);
                updateElement(spreadId, element.id, { box }, slideGroupRef.current);
            }}
            onSlideStart={() => {
                slideGroupRef.current = crypto.randomUUID();
                slideFromRef.current = element;
            }}
            onSlideEnd={() => {
                slideGroupRef.current = undefined;
                slideFromRef.current = null;
            }}
            testId={`mobile-photo-${dimension}`}
        />
    );

    const setBorder = (next: { widthPt: number; color: string }, groupId?: string) => {
        updateElement(spreadId, element.id, { content: { ...element.content, border: next } }, groupId);
    };

    return (
        <BottomSheet title="Photo style" onClose={onClose} isDocked testId="mobile-style-sheet">
            <h3 className="m-section">Size</h3>
            <div className="m-slider-pair">
                {renderSize('width')}
                {renderSize('height')}
            </div>
            <p className="m-hint">Drag the photo on the page to move it.</p>
            <h3 className="m-section">Shape</h3>
            <div className="m-chips">
                {FRAME_SHAPES.map(({ id, label }) => (
                    <button
                        key={label}
                        type="button"
                        className={`m-chip${id === element.frameShape ? ' active' : ''}`}
                        aria-pressed={id === element.frameShape}
                        onClick={() => updateElement(spreadId, element.id, { frameShape: id })}
                        data-testid={`mobile-shape-${id ?? 'square'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <h3 className="m-section">Shadow</h3>
            <div className="m-chips">
                {SHADOW_CHOICES.map(({ id, label }) => (
                    <button
                        key={label}
                        type="button"
                        className={`m-chip m-shadow-choice${id === shadowId ? ' active' : ''}`}
                        aria-pressed={id === shadowId}
                        onClick={() => updateElement(spreadId, element.id, { shadowPreset: id })}
                        data-testid={`mobile-shadow-${id ?? 'none'}`}
                    >
                        <span style={{ boxShadow: getShadowPresetCss(id) }} />
                        {label}
                    </button>
                ))}
            </div>
            <h3 className="m-section">Border</h3>
            <Swatches
                label="Border color"
                colors={BORDER_COLORS}
                selected={border.widthPt > 0 ? border.color : null}
                onSelect={(color) => setBorder({ color, widthPt: border.widthPt || INITIAL_BORDER_PT })}
                testId="mobile-border-color"
            />
            <label className="m-slider">
                <span>Width</span>
                <input
                    type="range"
                    min={0}
                    max={Math.max(MAX_BORDER_PT, border.widthPt)}
                    value={border.widthPt}
                    onPointerDown={() => {
                        slideGroupRef.current = crypto.randomUUID();
                    }}
                    onPointerUp={() => {
                        slideGroupRef.current = undefined;
                    }}
                    onChange={(e) => setBorder({ ...border, widthPt: Number(e.target.value) }, slideGroupRef.current)}
                    data-testid="mobile-border-width"
                />
                <output>{Math.round(border.widthPt)} pt</output>
            </label>
            <button type="button" className="m-button secondary m-wide" onClick={onApplyToPage} data-testid="mobile-style-apply-all">
                Apply to all photos on this page
            </button>
        </BottomSheet>
    );
};
