import { useEffect, useState } from 'react';

/** Content size of an element in CSS px, or null until it is measured. Attach `ref` to the element. */
export const useElementSize = () => {
    const [element, ref] = useState<HTMLElement | null>(null);
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);

    useEffect(() => {
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => {
            const { width, height } = entry.contentRect;
            setSize({ width, height });
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [element]);

    return { ref, element, size };
};
