import React, { useEffect, useRef, useState } from 'react';
import { NumberInput } from '../../components/common/NumberInput';
import { useSetSettings, useUndo } from '../../states/albumStore';
import { isTextElement, type AlbumSettings, type PageElement, type Unit } from '../../types';
import { BottomSheet } from '../components/BottomSheet';
import { fitText, isBlank } from '../../services/textFit';
import { showToast } from '../toastStore';

interface PageSize {
    width: number;
    height: number;
}

/** Same limits as the desktop settings. */
const MIN_SIZE = 1;
const MAX_SIZE = 24;

/** Common sizes as [short side, long side]. */
const PRESETS: Record<Unit, [number, number][]> = {
    inch: [[5, 7], [6, 8], [8, 10], [8.5, 11], [11, 14], [8, 8], [10, 10], [12, 12]],
    cm: [[10, 15], [13, 18], [15, 20], [18, 24], [15, 15], [20, 20]],
};
const OUTLINE_PX = 34;

interface PageSizeSheetProps {
    settings: AlbumSettings;
    /** Everything on the album's pages. */
    elements: PageElement[];
    onClose: () => void;
}

/** Page size of the whole album. Nothing changes until it is applied, so it is one undo step. */
export const PageSizeSheet: React.FC<PageSizeSheetProps> = ({ settings, elements, onClose }) => {
    const setSettings = useSetSettings();
    const undo = useUndo();
    const { unit } = settings;
    const [{ width, height }, setSize] = useState<PageSize>({ width: settings.pageWidth, height: settings.pageHeight });
    // Kept apart from the size, so that picking a square does not lose it.
    const [isLandscape, setIsLandscape] = useState(settings.pageWidth > settings.pageHeight);

    const changeSize = (size: PageSize) => {
        setSize(size);
        if (size.width !== size.height) setIsLandscape(size.width > size.height);
    };
    const turn = (landscape: boolean) => {
        const [short, long] = [Math.min(width, height), Math.max(width, height)];
        setSize(landscape ? { width: long, height: short } : { width: short, height: long });
        setIsLandscape(landscape);
    };
    const toLength = (value: string) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, Number(value)));

    const [isApplying, setIsApplying] = useState(false);
    const isOpenRef = useRef(true);
    useEffect(() => {
        isOpenRef.current = true;
        return () => {
            isOpenRef.current = false;
        };
    }, []);

    const apply = async () => {
        if (width === settings.pageWidth && height === settings.pageHeight) {
            onClose();
            return;
        }
        // Letters keep their size, so on a smaller page text needs more room or it gets cut off.
        setIsApplying(true);
        const texts: PageElement[] = [];
        try {
            for (const element of elements) {
                if (!isTextElement(element) || isBlank(element)) continue;
                texts.push(await fitText(element, element.box, { pageWidth: width, pageHeight: height }));
                if (!isOpenRef.current) return; // Cancelled.
            }
        } catch (error) {
            console.error('Failed to fit text to the new page size:', error);
            showToast('The page size could not be changed. Please retry');
            setIsApplying(false);
            return;
        }
        setSettings({ pageWidth: width, pageHeight: height, isSquare: width === height }, texts);
        onClose();
        showToast(`Pages are now ${width} × ${height} ${unit}`, { label: 'Undo', run: undo });
    };

    return (
        <BottomSheet
            title="Page size"
            subtitle="For every page of this album"
            onClose={onClose}
            closeLabel="Cancel"
            footer={(
                <button type="button" className="m-button" disabled={isApplying} onClick={apply} data-testid="mobile-page-size-apply">
                    Use {width} × {height} {unit}
                </button>
            )}
            testId="mobile-page-size-sheet"
        >
            <div className="m-segments" role="group" aria-label="Orientation">
                {[false, true].map((landscape) => (
                    <button
                        key={String(landscape)}
                        type="button"
                        aria-pressed={isLandscape === landscape}
                        disabled={width === height}
                        onClick={() => turn(landscape)}
                        data-testid={`mobile-page-${landscape ? 'landscape' : 'portrait'}`}
                    >
                        {landscape ? 'Landscape' : 'Portrait'}
                    </button>
                ))}
            </div>
            <div className="m-page-sizes">
                {PRESETS[unit].map(([short, long]) => {
                    const size = isLandscape ? { width: long, height: short } : { width: short, height: long };
                    return (
                        <button
                            key={`${short}x${long}`}
                            type="button"
                            aria-pressed={size.width === width && size.height === height}
                            onClick={() => changeSize(size)}
                            data-testid={`mobile-page-size-${short}x${long}`}
                        >
                            <span className="m-page-outline">
                                <span
                                    style={{
                                        width: (size.width / long) * OUTLINE_PX,
                                        height: (size.height / long) * OUTLINE_PX,
                                    }}
                                />
                            </span>
                            {size.width} × {size.height}
                        </button>
                    );
                })}
            </div>
            <div className="m-size-inputs">
                <label>
                    Width ({unit})
                    <NumberInput
                        value={width}
                        onChange={(value) => changeSize({ width: toLength(value), height })}
                        min={MIN_SIZE}
                        max={MAX_SIZE}
                        step={0.25}
                        className=""
                        immediate
                        data-testid="mobile-page-width"
                    />
                </label>
                <label>
                    Height ({unit})
                    <NumberInput
                        value={height}
                        onChange={(value) => changeSize({ width, height: toLength(value) })}
                        min={MIN_SIZE}
                        max={MAX_SIZE}
                        step={0.25}
                        className=""
                        immediate
                        data-testid="mobile-page-height"
                    />
                </label>
            </div>
            {elements.length > 0 && (
                <p className="m-hint">Photos stretch with the page and text is refitted, so check your pages afterwards.</p>
            )}
        </BottomSheet>
    );
};
