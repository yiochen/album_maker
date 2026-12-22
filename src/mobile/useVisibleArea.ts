import { useEffect, useState } from 'react';

/**
 * The part of the screen above the on-screen keyboard, or null while no keyboard is open. Chrome on
 * Android lays the keyboard over the page and only reports it through the visual viewport.
 */
export const useVisibleArea = () => {
    const [area, setArea] = useState<{ height: number; top: number } | null>(null);

    useEffect(() => {
        const viewport = window.visualViewport;
        if (!viewport) return;
        const update = () => {
            const isCovered = window.innerHeight - viewport.height > 1;
            const next = isCovered ? { height: viewport.height, top: viewport.offsetTop } : null;
            setArea((current) => (
                current?.height === next?.height && current?.top === next?.top ? current : next
            ));
        };
        update();
        viewport.addEventListener('resize', update);
        viewport.addEventListener('scroll', update);
        return () => {
            viewport.removeEventListener('resize', update);
            viewport.removeEventListener('scroll', update);
        };
    }, []);

    return area;
};
