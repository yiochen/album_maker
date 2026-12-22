import React from 'react';

interface SwatchesProps {
    /** Accessible name of the group. */
    label: string;
    colors: string[];
    selected: string | null;
    onSelect: (color: string) => void;
    testId: string;
}

/** A row of colors to pick from. A selected color that is not in the list is shown in front. */
export const Swatches: React.FC<SwatchesProps> = ({ label, colors, selected, onSelect, testId }) => {
    const isListed = !selected || colors.includes(selected.toLowerCase());
    return (
        <div className="m-swatches" role="group" aria-label={label}>
            {(isListed ? colors : [selected, ...colors]).map((color) => {
                const isSelected = color.toLowerCase() === selected?.toLowerCase();
                return (
                    <button
                        key={color}
                        type="button"
                        className={isSelected ? 'chosen' : ''}
                        aria-label={color}
                        aria-pressed={isSelected}
                        onClick={() => onSelect(color)}
                        data-testid={`${testId}-${color.slice(1)}`}
                    >
                        <span style={{ background: color }} />
                    </button>
                );
            })}
        </div>
    );
};
