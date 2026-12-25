import React, { useEffect, useRef } from 'react';
import { FONT_FAMILIES, getLabelFontFamily, isSimplifiedOnly } from '../../utils/fonts';
import type { FontFamily } from '../../utils/fonts';
import { BottomSheet } from '../components/BottomSheet';

interface FontSheetProps {
    selected: FontFamily;
    onSelect: (font: FontFamily) => void;
    onClose: () => void;
}

/** List of all fonts, over the text sheet. Picking one closes it, so that the page is visible again. */
export const FontSheet: React.FC<FontSheetProps> = ({ selected, onSelect, onClose }) => {
    const selectedRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        selectedRef.current?.scrollIntoView({ block: 'center' });
    }, []);

    return (
        <BottomSheet title="Font" closeLabel="Cancel" onClose={onClose} testId="mobile-font-sheet">
            {FONT_FAMILIES.map((font) => (
                <button
                    key={font.id}
                    ref={font === selected ? selectedRef : undefined}
                    type="button"
                    className={`m-font-option${font === selected ? ' active' : ''}`}
                    aria-pressed={font === selected}
                    onClick={() => {
                        onSelect(font);
                        onClose();
                    }}
                    data-testid={`mobile-text-font-${font.id}`}
                >
                    <span style={{ fontFamily: getLabelFontFamily(font) }}>{font.label}</span>
                    {isSimplifiedOnly(font) && <small>Simplified only</small>}
                </button>
            ))}
        </BottomSheet>
    );
};
