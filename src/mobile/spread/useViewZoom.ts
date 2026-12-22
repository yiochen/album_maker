import { useRef, useState } from 'react';
import type { PinchUpdate } from '../gestures/useCanvasGestures';
import { moveViewZoom, NO_ZOOM, pinchViewZoom, type ViewZoom } from './viewLayout';

/** Below this, lifting the fingers goes back to the fitted page. */
const SNAP_BACK_SCALE = 1.1;

/**
 * Pinch zoom of the page. Belongs to one view: another page, or any other `viewKey`, starts fitted.
 */
export const useViewZoom = (stage: HTMLElement | null, viewKey: string) => {
    const [state, setState] = useState<{ key: string; zoom: ViewZoom; isMoving: boolean } | null>(null);
    // Several touch events can arrive between two renders, and each builds on the one before.
    const latestRef = useRef<{ key: string; zoom: ViewZoom } | null>(null);
    const current = state?.key === viewKey ? state : null;

    const change = (update: (zoom: ViewZoom, area: DOMRect) => ViewZoom, isMoving = true) => {
        if (!stage) return;
        const latest = latestRef.current?.key === viewKey ? latestRef.current.zoom : NO_ZOOM;
        const zoom = update(latest, stage.getBoundingClientRect());
        latestRef.current = { key: viewKey, zoom };
        setState({ key: viewKey, zoom, isMoving });
    };

    return {
        zoom: current?.zoom ?? NO_ZOOM,
        isZoomed: (current?.zoom.scale ?? 1) > 1,
        isMoving: current?.isMoving ?? false,
        pinch: ({ scaleBy, dx, dy, x, y }: PinchUpdate) => change((zoom, area) => {
            const to = { x: x - area.left, y: y - area.top };
            return pinchViewZoom(zoom, scaleBy, { x: to.x - dx, y: to.y - dy }, to, area.width, area.height);
        }),
        panBy: (dx: number, dy: number) => change((zoom, area) => moveViewZoom(zoom, dx, dy, area.width, area.height)),
        end: () => {
            // Not `current`: the last touch may not have been rendered yet.
            if (latestRef.current?.key === viewKey) change((zoom) => (zoom.scale < SNAP_BACK_SCALE ? NO_ZOOM : zoom), false);
        },
    };
};
