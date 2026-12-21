import type { PageSide } from '../../services/templateLayout';

/*
 * Geometry of the spread strip, in CSS px. Every spread is laid out at page-view size, side by
 * side, and the whole strip is moved and scaled to show one page or one full spread.
 */

export interface PagePosition {
    spreadIndex: number;
    side: PageSide;
}

export interface StripLayout {
    pageWidth: number;
    pageHeight: number;
    /** Distance between the left edges of neighbouring spreads. */
    spreadStride: number;
}

export interface StripTransform {
    x: number;
    y: number;
    scale: number;
}

const SPREAD_GAP = 28;
/** Room beside the focused page, so the other page shows at the edge of the screen. */
const PEEK_WIDTH = 60;
const VERTICAL_MARGIN = 40;
const WHOLE_SPREAD_MARGIN = 24;
const MIN_PAGE_WIDTH = 120;

export function computeStripLayout(viewWidth: number, viewHeight: number, pageAspectRatio: number): StripLayout {
    const pageWidth = Math.max(
        MIN_PAGE_WIDTH,
        Math.min(viewWidth - PEEK_WIDTH, (viewHeight - VERTICAL_MARGIN) * pageAspectRatio),
    );
    return {
        pageWidth,
        pageHeight: pageWidth / pageAspectRatio,
        spreadStride: pageWidth * 2 + SPREAD_GAP,
    };
}

export function computeStripTransform(
    layout: StripLayout,
    viewWidth: number,
    viewHeight: number,
    position: PagePosition,
    isWholeSpread: boolean,
): StripTransform {
    const { pageWidth, pageHeight, spreadStride } = layout;
    const spreadLeft = position.spreadIndex * spreadStride;

    if (isWholeSpread) {
        const scale = Math.min(
            (viewWidth - WHOLE_SPREAD_MARGIN) / (pageWidth * 2),
            (viewHeight - VERTICAL_MARGIN) / pageHeight,
        );
        return {
            x: (viewWidth - pageWidth * 2 * scale) / 2 - spreadLeft * scale,
            y: (viewHeight - pageHeight * scale) / 2,
            scale,
        };
    }

    // Shift the page off centre, away from the other page, so more of that page shows.
    const outerMargin = Math.max(14, (viewWidth - pageWidth) / 2 - 16);
    const x = position.side === 'left' ? outerMargin : viewWidth - outerMargin - pageWidth * 2;
    return { x: x - spreadLeft, y: (viewHeight - pageHeight) / 2, scale: 1 };
}

/** The page (or spread, when showing whole spreads) one step before or after. Null at either end. */
export function stepPosition(
    position: PagePosition,
    step: 1 | -1,
    spreadCount: number,
    isWholeSpread: boolean,
): PagePosition | null {
    const { spreadIndex, side } = position;
    if (!isWholeSpread && step === 1 && side === 'left') return { spreadIndex, side: 'right' };
    if (!isWholeSpread && step === -1 && side === 'right') return { spreadIndex, side: 'left' };

    const next = spreadIndex + step;
    if (next < 0 || next >= spreadCount) return null;
    return { spreadIndex: next, side: step === 1 ? 'left' : 'right' };
}
