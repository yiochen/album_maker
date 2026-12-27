/** The small date in the corner of printed photos. */
import type { AlbumSettings, FrameShape, ImageContent, ImagePageElement, PoolImage } from '../types';
import { resolveFontFace, DEFAULT_FONT } from './fonts';
import { GOOGLE_PHOTOS_SOURCE_ID } from './importedPhotos';

const DATE_STYLE = { fontFamily: DEFAULT_FONT.cssValue, fontWeight: 'normal', fontStyle: 'normal' } as const;
/** About 2 mm high in print, whatever the size of the photo. */
const FONT_SIZE_PT = 6;
const MARGIN_PT = 4;
/** Trimming and the fold can take this much of a page's edge. */
const PAGE_EDGE_PT = 18;
const OUTLINE_PT = 0.75;

export const PHOTO_DATE_FACE = resolveFontFace(DATE_STYLE);

/**
 * Photos that a device imported from Google Photos itself used to get the time of the import, which
 * has milliseconds. Google's own times are whole seconds.
 */
const IMPORT_TIMES_FROM = Date.UTC(2026, 0, 28);
const isImportTime = (time: number) => time % 1000 !== 0 && time >= IMPORT_TIMES_FROM;

/** When a photo was taken, or undefined if that is not known. */
export function getTakenAt({ sourceId, sourceImageId, createdAt }: PoolImage): number | undefined {
    if (sourceId === GOOGLE_PHOTOS_SOURCE_ID) return createdAt === undefined || isImportTime(createdAt) ? undefined : createdAt;
    // `createdAt` of uploads can be the time of the upload. Only the camera's date is in the ID.
    const cameraTime = sourceId === 'uploaded' ? /^(-?\d+)\//.exec(sourceImageId)?.[1] : undefined;
    return cameraTime === undefined ? undefined : Number(cameraTime);
}

/**
 * The day a photo was taken as YYYY-MM-DD, or undefined if that is not known. Uses this device's
 * time zone, so store the result: the server that draws exports is in another one.
 */
export function getTakenOn(image: PoolImage): string | undefined {
    const takenAt = getTakenAt(image);
    if (takenAt === undefined) return undefined;
    const date = new Date(takenAt);
    if (Number.isNaN(date.getTime())) return undefined;
    const pad = (value: number, length: number) => String(value).padStart(length, '0');
    return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** The date to draw on a photo, or undefined for none. */
export const getPhotoDate = ({ showPhotoDates }: AlbumSettings, { takenOn, isPlaceholder }: ImageContent): string | undefined => (
    showPhotoDates && !isPlaceholder ? takenOn?.replaceAll('-', '.') : undefined
);

interface Rect { left: number; top: number; width: number; height: number }

/** How far the date is from the right and bottom edges of a photo, in px. `photo` is where it is on the spread. */
export function getDateInsets(photo: Rect, spread: { width: number; height: number }, rotation: ImagePageElement['rotation'], ppi: number) {
    const margin = (MARGIN_PT * ppi) / 72;
    if (rotation) return { right: margin, bottom: margin };
    const right = photo.left + photo.width;
    // Half a pixel more, because photos that end at the fold can be rounded past it.
    const pageRight = right <= spread.width / 2 + 0.5 ? spread.width / 2 : spread.width;
    const pageEdge = (PAGE_EDGE_PT * ppi) / 72;
    return {
        right: Math.max(margin, pageEdge - (pageRight - right)),
        bottom: Math.max(margin, pageEdge - (spread.height - (photo.top + photo.height))),
    };
}

/** Draws the date in the bottom right corner, or in the middle of a frame without corners. All sizes are physical, so it never scales with the photo. */
export function drawPhotoDate(
    ctx: OffscreenCanvasRenderingContext2D,
    date: string,
    photo: Rect,
    insets: { right: number; bottom: number },
    ppi: number,
    getFont: (style: typeof DATE_STYLE, sizePx: number) => string,
    frameShape?: FrameShape,
): void {
    const pxPerPt = ppi / 72;
    const fontSize = FONT_SIZE_PT * pxPerPt;
    ctx.save();
    ctx.textRendering = 'geometricPrecision';
    ctx.font = getFont(DATE_STYLE, fontSize);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const { width } = ctx.measureText(date);
    const margin = MARGIN_PT * pxPerPt;
    // A photo too small for the date goes without.
    if (width + insets.right + margin <= photo.width && fontSize + insets.bottom + margin <= photo.height) {
        const x = frameShape === 'oval'
            ? photo.left + (photo.width - width) / 2
            : photo.left + photo.width - insets.right - width;
        const y = photo.top + photo.height - insets.bottom;
        // A thin outline keeps it readable on bright photos.
        ctx.lineJoin = 'round';
        ctx.lineWidth = OUTLINE_PT * pxPerPt;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.strokeText(date, x, y);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(date, x, y);
    }
    ctx.restore();
}
