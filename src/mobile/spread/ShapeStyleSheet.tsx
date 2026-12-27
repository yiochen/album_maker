import React from 'react';
import { useAlbumSettings, useUpdateElement } from '../../states/albumStore';
import type { ShapePageElement } from '../../types';
import { getColorTheme } from '../../utils/colorThemes';
import { getShapeBorder } from '../../utils/shapeUtils';
import { BottomSheet } from '../components/BottomSheet';
import { Swatches } from '../components/Swatches';

/** The colors that the designed layouts use. */
const COLORS = ['#ffffff', '#f6f0e4', '#f1ddd3', '#dfe6da', '#cdb08a', '#dba63f', '#b89455', '#b5583a', '#7f9079', '#22304a', '#1c1d22'];

interface ShapeStyleSheetProps {
    spreadId: string;
    element: ShapePageElement;
    onClose: () => void;
}

/** Color of one shape, or of its line if it is only an outline. */
export const ShapeStyleSheet: React.FC<ShapeStyleSheetProps> = ({ spreadId, element, onClose }) => {
    const updateElement = useUpdateElement();
    const { content } = element;
    const theme = getColorTheme(useAlbumSettings()?.colorTheme);
    const { paper, tint, accent2, accent, panel, panelDetail } = theme?.colors ?? {};
    const themeColors = [paper, tint, accent2, accent, panelDetail, panel].filter((color) => color !== undefined);
    const setColor = (color: string) => {
        const update = content.fill === null ? { border: { ...getShapeBorder(content), color } } : { fill: color };
        updateElement(spreadId, element.id, { content: { ...content, ...update } });
    };
    return (
        <BottomSheet title="Shape color" onClose={onClose} isDocked testId="mobile-shape-style-sheet">
            <Swatches
                label="Shape color"
                colors={[...new Set([...themeColors, ...COLORS])]}
                selected={content.fill ?? getShapeBorder(content).color}
                onSelect={setColor}
                testId="mobile-shape-color"
            />
        </BottomSheet>
    );
};
