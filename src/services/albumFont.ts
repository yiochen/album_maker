/**
 * The font that new text boxes of an album start with: the one last picked for a whole text box on
 * this device, or else the one most of the album's text has.
 */
import type { Editor } from '@tiptap/core';
import { isTextElement, type Spread } from '../types';
import { DEFAULT_FONT, resolveFontFamily, type FontFamily } from '../utils/fonts';

const STORAGE_KEY = 'album-maker-last-fonts';

/** Font CSS values by album ID. */
function readLastFonts(): Record<string, string> {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, string>;
    } catch {
        return {};
    }
}

/** Remembers a font that was picked for a whole text box. A few words in another font don't count. */
export function rememberFont(albumId: string, font: FontFamily): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readLastFonts(), [albumId]: font.cssValue }));
    } catch (error) {
        // Only a convenience, so a full or blocked storage must not get in the way of editing.
        console.warn('The last font can not be remembered:', error);
    }
}

/** Whether everything in the editor is selected, which is also true when it is empty. */
export function isAllTextSelected({ state: { doc, selection } }: Editor): boolean {
    return doc.textBetween(selection.from, selection.to) === doc.textContent;
}

function getMostUsedFont(spreads: Spread[]): FontFamily {
    const lengths = new Map<FontFamily, number>();
    for (const { content } of spreads.flatMap(({ elements }) => elements).filter(isTextElement)) {
        for (const { text, style } of content.runs) {
            const font = resolveFontFamily(style?.fontFamily ?? content.defaultStyle.fontFamily);
            lengths.set(font, (lengths.get(font) ?? 0) + text.trim().length);
        }
    }
    let mostUsed = DEFAULT_FONT;
    for (const [font, length] of lengths) {
        if (length > (lengths.get(mostUsed) ?? 0)) mostUsed = font;
    }
    return mostUsed;
}

export function getNewTextFont(albumId: string | undefined, spreads: Spread[]): FontFamily {
    const lastFont = albumId && readLastFonts()[albumId];
    return lastFont ? resolveFontFamily(lastFont) : getMostUsedFont(spreads);
}
