import React from 'react';
import { ThemePicker } from '../../components/ThemePicker';
import { BottomSheet } from '../components/BottomSheet';

/** Colors of the whole album. The storyboard behind the sheet changes right away. */
export const ThemeSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => (
    <BottomSheet title="Color theme" onClose={onClose} isDocked testId="mobile-theme-sheet">
        <ThemePicker />
    </BottomSheet>
);
