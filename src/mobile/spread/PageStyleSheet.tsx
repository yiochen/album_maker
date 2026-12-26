import React from 'react';
import { useUpdateSpread } from '../../states/albumStore';
import type { Spread } from '../../types';
import { DEFAULT_PAGE_BACKGROUND, getPageBackgrounds } from '../../utils/pageBackground';
import { BottomSheet } from '../components/BottomSheet';
import { Swatches } from '../components/Swatches';

const BACKGROUNDS = [DEFAULT_PAGE_BACKGROUND, '#f6f0e4', '#ebe6df', '#dfe6da', '#f4e1dc', '#2b2a28'];

interface PageStyleSheetProps {
    spread: Spread;
    onClose: () => void;
}

/** What can be styled while nothing is selected. The background belongs to the spread, not to one page. */
export const PageStyleSheet: React.FC<PageStyleSheetProps> = ({ spread, onClose }) => {
    const updateSpread = useUpdateSpread();
    return (
        <BottomSheet
            title="Page style"
            subtitle="Tap a photo to style it instead"
            onClose={onClose}
            isDocked
            testId="mobile-page-style-sheet"
        >
            <h3 className="m-section">Background of both pages</h3>
            <Swatches
                label="Page background"
                colors={BACKGROUNDS}
                selected={getPageBackgrounds(spread).left ?? DEFAULT_PAGE_BACKGROUND}
                onSelect={(background) => updateSpread(spread.id, { background, rightBackground: undefined })}
                testId="mobile-page-background"
            />
        </BottomSheet>
    );
};
