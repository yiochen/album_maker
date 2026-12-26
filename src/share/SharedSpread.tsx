import React, { useEffect, useRef, useState } from 'react';
import type { AlbumSettings, Spread } from '../types';
import { loadFonts } from '../utils/fontLoader';
import { getCanvasFont } from '../utils/fonts';
import { drawSpread, getSpreadSize } from '../utils/spreadRenderer';

/** Photos are 1024 px, so a sharper canvas would only need more memory. */
const MAX_WIDTH_PX = 2400;
const RETRY_MS = 4000;
const MAX_RETRIES = 3;

interface SharedSpreadProps {
    spread: Spread;
    settings: AlbumSettings;
    /** Width of both pages in CSS px. */
    width: number;
    loadPhoto: (assetId: string) => Promise<Blob | null>;
    label: string;
}

/** Draws a spread like thumbnails and exports do. */
export const SharedSpread: React.FC<SharedSpreadProps> = ({ spread, settings, width, loadPhoto, label }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [retries, setRetries] = useState(0);
    const [isDrawn, setIsDrawn] = useState(false);
    const widthPx = Math.min(MAX_WIDTH_PX, Math.round(width * window.devicePixelRatio));

    useEffect(() => {
        let isCurrent = true;
        let timer: number | undefined;
        const draw = async () => {
            const ppi = widthPx / (settings.pageWidth * 2);
            const size = getSpreadSize(settings, ppi);
            // Not on the visible canvas, which would show the photos one by one.
            const buffer = document.createElement('canvas');
            buffer.width = size.width;
            buffer.height = size.pageHeight;
            let isComplete = false;
            try {
                const context = buffer.getContext('2d') as unknown as OffscreenCanvasRenderingContext2D;
                const result = await drawSpread(context, spread, settings, { ppi, format: 'jpeg' }, {
                    loadFonts: (faces) => loadFonts(faces),
                    getFont: getCanvasFont,
                    loadImage: async ({ assetId }) => {
                        const blob = await loadPhoto(assetId);
                        if (!blob) throw new Error(`The server does not have photo ${assetId}`);
                        const bitmap = await createImageBitmap(blob);
                        return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
                    },
                    maxLoadedImages: 4,
                });
                isComplete = !result.hasMissingImages;
                const canvas = canvasRef.current;
                if (!isCurrent || !canvas) return;
                canvas.width = size.width;
                canvas.height = size.pageHeight;
                canvas.getContext('2d')?.drawImage(buffer, 0, 0);
                setIsDrawn(true);
            } catch (error) {
                console.error('A page could not be drawn:', error);
            }
            if (isCurrent && !isComplete && retries < MAX_RETRIES) {
                timer = window.setTimeout(() => setRetries(retries + 1), RETRY_MS);
            }
        };
        void draw();
        return () => {
            isCurrent = false;
            window.clearTimeout(timer);
        };
    }, [spread, settings, widthPx, loadPhoto, retries]);

    return <canvas ref={canvasRef} role="img" aria-label={label} data-drawn={isDrawn} data-testid="shared-spread-canvas" />;
};
