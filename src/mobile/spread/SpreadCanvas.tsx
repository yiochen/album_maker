import React, { useEffect, useRef, useState } from 'react';
import * as fabric from 'fabric';
import { APP_CONFIG } from '../../config';
import { useImageVersion } from '../../states/syncStore';
import type { AlbumSettings, Spread } from '../../types';
import { renderSpread } from '../../utils/fabricRenderer';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';

interface SpreadCanvasProps {
    spread: Spread;
    settings: AlbumSettings;
    /** On-screen width of the spread in CSS px. */
    displayWidth: number;
}

/**
 * Draws one spread with the same renderer as the desktop editor. It is display only: touches are
 * handled by the gesture layer above it, never by Fabric.
 */
const SpreadCanvasView: React.FC<SpreadCanvasProps> = ({ spread, settings, displayWidth }) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const [canvas, setCanvas] = useState<fabric.StaticCanvas | null>(null);
    const imageVersion = useImageVersion();
    const renderQueueRef = useRef<Promise<void>>(Promise.resolve());
    const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        const element = document.createElement('canvas');
        host.appendChild(element);
        const created = new fabric.StaticCanvas(element, {
            width: maxWidth,
            height: maxHeight,
            backgroundColor: '#ffffff',
            // 96 PPI is already about twice the size shown on a phone. Multiplying it by the
            // screen density would use tens of MB per spread.
            enableRetinaScaling: false,
        });
        created.setDimensions({ width: '100%', height: '100%' }, { cssOnly: true });
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the canvas only exists after mount
        setCanvas(created);
        return () => {
            void created.dispose();
            element.remove();
        };
    }, [maxWidth, maxHeight]);

    useEffect(() => {
        if (!canvas) return;
        let isStale = false;
        // Renders are async and update the canvas in place, so they must not overlap.
        renderQueueRef.current = renderQueueRef.current
            .then(async () => {
                if (isStale) return;
                await renderSpread(spread, settings, canvas, {
                    ppi: APP_CONFIG.SCREEN_PPI,
                    imageVersion,
                    interactivityOptions: { zoom: (displayWidth / maxWidth) * 100 },
                });
                if (hostRef.current) hostRef.current.dataset.renderedVersion = spread.versionId;
            })
            .catch((error) => {
                if (!isStale) console.error('Failed to render spread:', error);
            });
        return () => {
            isStale = true;
        };
    }, [canvas, spread, settings, displayWidth, maxWidth, imageVersion]);

    return <div ref={hostRef} className="m-spread-canvas" data-testid="mobile-spread-canvas" />;
};

export const SpreadCanvas = React.memo(SpreadCanvasView);
