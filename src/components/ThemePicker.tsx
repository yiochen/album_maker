import React from 'react';
import { useColorTheme } from '../hooks/useColorTheme';
import { COLOR_THEMES } from '../utils/colorThemes';

/** Some colors of the layouts themselves, for the choice without a theme. */
const OWN_COLORS = ['#f6f0e4', '#7f9079', '#b5583a', '#dba63f', '#22304a'];

const CHOICES = [
    { id: undefined, name: 'Original', colors: OWN_COLORS },
    ...COLOR_THEMES.map(({ id, name, colors: { paper, accent2, accent, panel, ink } }) => (
        { id, name, colors: [paper, accent2, accent, panel, ink] }
    )),
];

/** Picks the colors for all designed pages of the album. Each choice is one undo step. */
export const ThemePicker: React.FC = () => {
    const { themeId, setThemeId } = useColorTheme();
    return (
        <>
            <div className="theme-picker" role="group" aria-label="Color theme">
                {CHOICES.map(({ id, name, colors }) => (
                    <button
                        key={name}
                        type="button"
                        className="theme-choice"
                        aria-pressed={id === themeId}
                        onClick={() => setThemeId(id)}
                        data-testid={`color-theme-${id ?? 'original'}`}
                    >
                        <span className="theme-colors" aria-hidden="true">
                            {colors.map((color, index) => <span key={index} style={{ background: color }} />)}
                        </span>
                        {name}
                    </button>
                ))}
            </div>
            <p className="theme-hint">
                Colors all covers and artistic layouts in this album. Colors you picked yourself stay.
            </p>
        </>
    );
};
