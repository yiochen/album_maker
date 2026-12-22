/**
 * Migration from system fonts to the bundled fonts of `utils/fonts.ts`.
 *
 * The bundled fonts have the metrics of the ones they replace, so saved line breaks still fit. Only
 * text that was laid out with another font, such as on a phone without Georgia, is laid out again.
 */
import { albumDB } from '../db';
import type { Album, TextContent, TextPageElement } from '../types';
import { getCanvasFont, getTextFaces, resolveFontFamily } from '../utils/fonts';
import { loadFonts } from '../utils/fontLoader';
import { calculateCanvasMaxDimensions } from '../utils/imageUtils';
import { fitText } from './textFit';

type JsonObject = Record<string, unknown>;

const FONT_LOAD_TIMEOUT_MS = 8000;
const PT_PER_PX = 72 / 96;

const isObject = (value: unknown): value is JsonObject => (
    typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** Returns the same object if its font is current or not set. */
function renameFont<T>(style: T): T {
    if (!isObject(style) || typeof style.fontFamily !== 'string') return style;
    const { cssValue } = resolveFontFamily(style.fontFamily);
    return cssValue === style.fontFamily ? style : { ...style, fontFamily: cssValue };
}

/** Map an array, returning the original one when no item changed. */
function mapIfChanged(items: unknown[], map: (item: unknown) => unknown): unknown[] {
    const mapped = items.map(map);
    return mapped.some((item, index) => item !== items[index]) ? mapped : items;
}

function renameTextFonts(element: unknown): unknown {
    if (!isObject(element) || element.type !== 'text' || !isObject(element.content)) return element;
    const { content } = element;
    const defaultStyle = renameFont(content.defaultStyle);
    const runs = Array.isArray(content.runs)
        ? mapIfChanged(content.runs, (run) => {
            if (!isObject(run)) return run;
            const style = renameFont(run.style);
            return style === run.style ? run : { ...run, style };
        })
        : content.runs;
    if (defaultStyle === content.defaultStyle && runs === content.runs) return element;
    return { ...element, content: { ...content, defaultStyle, runs } };
}

/** Whether every line still fits the box, and every run still ends before the next one on its line. */
function hasFittingRuns(content: TextContent, boxWidthPt: number, ctx: OffscreenCanvasRenderingContext2D): boolean {
    ctx.textRendering = 'geometricPrecision';
    return content.runs.every((run, index) => {
        const text = run.text.trimEnd();
        if (text === '' || run.x === undefined) return true;
        const style = { ...content.defaultStyle, ...run.style };
        ctx.font = getCanvasFont(style, style.fontSize / PT_PER_PX);
        const width = ctx.measureText(text).width * PT_PER_PX;
        const next = content.runs[index + 1];
        const limit = next?.x !== undefined && next.baselineY === run.baselineY && next.x > run.x ? next.x : boxWidthPt;
        // Kerning and rounding differ slightly between fonts and browsers.
        return run.x + width <= limit + Math.max(1, width * 0.02);
    });
}

async function refitText(element: TextPageElement, settings: Album['settings']): Promise<TextPageElement> {
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    if (!ctx) return element;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Loading the font timed out')), FONT_LOAD_TIMEOUT_MS);
    });
    await Promise.race([loadFonts(getTextFaces(element.content)), timeout]).finally(() => clearTimeout(timeoutId));

    const { maxWidth } = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
    const boxWidthPt = (element.box.x2 - element.box.x1) * maxWidth * PT_PER_PX;
    return hasFittingRuns(element.content, boxWidthPt, ctx) ? element : fitText(element, element.box, settings);
}

/**
 * Rewrite an album document of any version to use only bundled fonts.
 * Does not validate: malformed parts pass through for the schema check to reject.
 */
export async function migrateAlbumFonts(album: unknown): Promise<{ album: unknown; changed: boolean }> {
    if (!isObject(album) || !Array.isArray(album.spreads)) return { album, changed: false };

    const renamed = new Set<unknown>();
    const spreads = mapIfChanged(album.spreads, (spread) => {
        if (!isObject(spread) || !Array.isArray(spread.elements)) return spread;
        const elements = mapIfChanged(spread.elements, (element) => {
            const result = renameTextFonts(element);
            if (result !== element) renamed.add(result);
            return result;
        });
        // A thumbnail drawn with the old font must not be reused.
        return elements === spread.elements ? spread : { ...spread, elements, versionId: crypto.randomUUID() };
    });
    if (spreads === album.spreads) return { album, changed: false };

    const settings = album.settings as Album['settings'];
    for (const spread of spreads as Album['spreads']) {
        if (!Array.isArray(spread?.elements)) continue;
        for (const [index, element] of spread.elements.entries()) {
            if (!renamed.has(element)) continue;
            try {
                spread.elements[index] = await refitText(element as TextPageElement, settings);
            } catch (error) {
                // The metrics match, so the saved lines are the best guess.
                console.warn(`Keeping the line breaks of text ${element.id}:`, error);
            }
        }
    }
    return { album: { ...album, spreads }, changed: true };
}

/** Whether stored album JSON names a font that is not bundled, without parsing it. */
function hasOldFonts(json: string): boolean {
    return [...json.matchAll(/"fontFamily":"((?:[^"\\]|\\.)*)"/g)]
        .some(([, value]) => resolveFontFamily(value).cssValue !== value);
}

/** Move all albums in IndexedDB to the bundled fonts. Does nothing when run again. */
export async function migrateStoredFonts(): Promise<void> {
    for (const record of await albumDB.getAll()) {
        if (!hasOldFonts(record.data)) continue;
        try {
            const { album, changed } = await migrateAlbumFonts(JSON.parse(record.data));
            if (changed) await albumDB.replaceData(record, JSON.stringify(album));
        } catch (error) {
            console.error(`Failed to migrate the fonts of album ${record.id}:`, error);
        }
    }
}
