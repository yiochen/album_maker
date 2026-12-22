import React from 'react';
import { isImageElement, isTextElement, type PageElement, type Spread } from '../../types';

interface ElementTargetsProps {
    spread: Spread;
    selectedId: string | null;
    /** The photo being dragged, and the frame it would land in. */
    liftedId?: string;
    dropTargetId?: string | null;
}

const describe = (element: PageElement): string => {
    if (isImageElement(element)) return element.content.isPlaceholder ? 'Empty frame. Tap to add a photo.' : 'Photo';
    if (isTextElement(element)) return element.content.runs.map((run) => run.text).join('').trim() || 'Empty text';
    return 'Shape';
};

/**
 * Invisible boxes over the drawn elements, in the same stacking order. The browser does the hit
 * testing, rotation included, and screen readers get something to find.
 */
export const ElementTargets: React.FC<ElementTargetsProps> = ({ spread, selectedId, liftedId, dropTargetId }) => (
    <>
        {spread.elements.map((element) => {
            const { x1, y1, x2, y2 } = element.box;
            const isSelected = element.id === selectedId;
            const state = [
                isSelected && ' chosen',
                element.id === liftedId && ' lifted',
                element.id === dropTargetId && ' drop-target',
            ].filter(Boolean).join('');
            return (
                <div
                    key={element.id}
                    className={`m-element${state}`}
                    role="img"
                    aria-label={describe(element)}
                    data-element-id={element.id}
                    data-element-type={element.type}
                    data-selected={isSelected}
                    data-empty={isImageElement(element) && !!element.content.isPlaceholder}
                    data-asset-id={isImageElement(element) ? element.content.assetId ?? undefined : undefined}
                    data-testid="mobile-element"
                    style={{
                        left: `${x1 * 100}%`,
                        top: `${y1 * 100}%`,
                        width: `${(x2 - x1) * 100}%`,
                        height: `${(y2 - y1) * 100}%`,
                        transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                    }}
                />
            );
        })}
    </>
);
