/** The outlines that photo frames can have. Both renderers trace them here, so they look the same. */
import type { FrameShape } from '../types';

interface Rect { left: number; top: number; width: number; height: number }
type PathContext = Pick<CanvasPath, 'rect' | 'moveTo' | 'lineTo' | 'arc' | 'ellipse' | 'closePath'>;

/** The choices for a photo, for pickers. */
export const FRAME_SHAPES: { id: FrameShape | undefined; label: string }[] = [
    { id: undefined, label: 'Square' },
    { id: 'rounded', label: 'Rounded' },
    { id: 'arch', label: 'Arch' },
    { id: 'oval', label: 'Oval' },
];

/** Rounded corners have the same size in print on every photo, so photos next to each other match. */
const CORNER_RADIUS_INCHES = 0.2;

/** Radius of the top and the bottom corners in px. An arch's meet in the middle unless it is very wide. */
function getRadii(shape: 'rounded' | 'arch', width: number, height: number, ppi: number) {
    if (shape === 'arch') return { top: Math.min(width / 2, height), bottom: 0 };
    const radius = Math.min(CORNER_RADIUS_INCHES * ppi, width / 2, height / 2);
    return { top: radius, bottom: radius };
}

/** Adds the outline of a frame to the current path. */
export function traceFrame(
    ctx: PathContext,
    shape: FrameShape | undefined,
    { left, top, width, height }: Rect,
    ppi: number,
): void {
    if (!shape) {
        ctx.rect(left, top, width, height);
        return;
    }
    if (shape === 'oval') {
        ctx.moveTo(left + width, top + height / 2);
        ctx.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
        ctx.closePath();
        return;
    }
    const radii = getRadii(shape, width, height, ppi);
    const right = left + width;
    const bottom = top + height;
    // Each arc starts with a line from where the last one ended.
    ctx.moveTo(left, bottom - radii.bottom);
    ctx.arc(left + radii.top, top + radii.top, radii.top, Math.PI, Math.PI * 1.5);
    ctx.arc(right - radii.top, top + radii.top, radii.top, Math.PI * 1.5, Math.PI * 2);
    ctx.arc(right - radii.bottom, bottom - radii.bottom, radii.bottom, 0, Math.PI / 2);
    ctx.arc(left + radii.bottom, bottom - radii.bottom, radii.bottom, Math.PI / 2, Math.PI);
    ctx.closePath();
}

/** The same outline for a DOM element of this size. */
export function getFrameBorderRadius(
    shape: FrameShape | undefined,
    width: number,
    height: number,
    ppi: number,
): string | undefined {
    if (!shape) return undefined;
    if (shape === 'oval') return '50%';
    const { top, bottom } = getRadii(shape, width, height, ppi);
    return `${top}px ${top}px ${bottom}px ${bottom}px`;
}
