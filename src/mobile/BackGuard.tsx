import React, { useCallback, useEffect, useState } from 'react';
import { showToast } from './toastStore';
import { useCloseOnBack } from './useCloseOnBack';

const CONFIRM_MS = 2500;

const BackCatcher: React.FC<{ onBack: () => void }> = ({ onBack }) => {
    useCloseOnBack(onBack);
    return null;
};

/**
 * Swiping between pages from the edge of the screen is Android's Back gesture, which a web page
 * cannot switch off. While this is mounted, one Back only shows a hint and a second one leaves.
 * Mount it only while no sheet is open, because the newest Back handler wins.
 */
export const BackGuard: React.FC = () => {
    const [isArmed, setIsArmed] = useState(true);

    useEffect(() => {
        if (isArmed) return;
        const timer = window.setTimeout(() => setIsArmed(true), CONFIRM_MS);
        return () => window.clearTimeout(timer);
    }, [isArmed]);

    const handleBack = useCallback(() => {
        setIsArmed(false);
        showToast('Go back again to leave this page');
    }, []);

    return isArmed ? <BackCatcher onBack={handleBack} /> : null;
};
