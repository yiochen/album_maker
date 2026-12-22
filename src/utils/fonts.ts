/**
 * The fonts text can use, and the only place that knows their names and files.
 *
 * Every environment that lays out or draws text uses these files, so a caption has the same line
 * breaks and looks the same everywhere. This module has no browser dependencies: Node can use it
 * with the TTF files in `fonts/`. Loading in browsers is in `fontLoader.ts`.
 */
import type { TextRun, TextStyle } from '../types';

/** Folder of the web fonts. Browsers cache them forever, so use a new one when a file changes. */
export const FONT_VERSION = 'v1';
export const FONT_PATH_PREFIX = '/fonts/';

export type FontWeight = NonNullable<TextStyle['fontWeight']>;
export type FontStyle = NonNullable<TextStyle['fontStyle']>;

/** One font file. */
export interface FontFaceFile {
    family: string;
    cssWeight: number;
    fontStyle: FontStyle;
    /** Path without extension, relative to `fonts/` for TTF and `public/fonts/<version>/` for WOFF2. */
    file: string;
}

export interface FontFamily {
    id: string;
    label: string;
    /** Name in CSS and canvas, and the start of `cssValue`. */
    family: string;
    /** What albums store in `fontFamily`. */
    cssValue: string;
    hasItalic: boolean;
    /** Distance from the bottom of a line's glyph box up to its baseline, in em. */
    descentEm: number;
    filePrefix: string;
    /** System fonts that albums used before, and which this one replaces with the same metrics. */
    replaces: string[];
}

// The replacements keep the baseline where the editor put it for the fonts they replace, so a
// caption does not move when it is edited again. The other values come from the font files.
const LEGACY_DESCENT_EM = 0.2;

export const FONT_FAMILIES: FontFamily[] = [
    { id: 'inter', label: 'Inter', family: 'Inter', cssValue: 'Inter, sans-serif', hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'inter/Inter', replaces: [] },
    { id: 'arimo', label: 'Arimo', family: 'Arimo', cssValue: 'Arimo, sans-serif', hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'arimo/Arimo', replaces: ['Arial', 'Helvetica'] },
    { id: 'tinos', label: 'Tinos', family: 'Tinos', cssValue: 'Tinos, serif', hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'tinos/Tinos', replaces: ['Times New Roman'] },
    { id: 'cousine', label: 'Cousine', family: 'Cousine', cssValue: 'Cousine, monospace', hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'cousine/Cousine', replaces: ['Courier New'] },
    // Gelasio's glyph box is taller than Georgia's. This value makes up for the difference.
    { id: 'gelasio', label: 'Gelasio', family: 'Gelasio', cssValue: 'Gelasio, serif', hasItalic: true, descentEm: 0.267, filePrefix: 'gelasio/Gelasio', replaces: ['Georgia'] },
    { id: 'playfair-display', label: 'Playfair Display', family: 'Playfair Display', cssValue: 'Playfair Display, serif', hasItalic: true, descentEm: 0.251, filePrefix: 'playfair-display/PlayfairDisplay', replaces: [] },
    { id: 'lora', label: 'Lora', family: 'Lora', cssValue: 'Lora, serif', hasItalic: true, descentEm: 0.274, filePrefix: 'lora/Lora', replaces: [] },
    { id: 'dancing-script', label: 'Dancing Script', family: 'Dancing Script', cssValue: 'Dancing Script, cursive', hasItalic: false, descentEm: 0.28, filePrefix: 'dancing-script/DancingScript', replaces: [] },
    { id: 'caveat', label: 'Caveat', family: 'Caveat', cssValue: 'Caveat, cursive', hasItalic: false, descentEm: 0.3, filePrefix: 'caveat/Caveat', replaces: [] },
];

export const DEFAULT_FONT = FONT_FAMILIES[0];

/** Weights of Inter that only the app's own interface uses. */
export const INTERFACE_FACES: FontFaceFile[] = [
    { family: 'Inter', cssWeight: 500, fontStyle: 'normal', file: 'inter/Inter-Medium' },
    { family: 'Inter', cssWeight: 600, fontStyle: 'normal', file: 'inter/Inter-SemiBold' },
];

const byName = new Map<string, FontFamily>();
for (const font of FONT_FAMILIES) {
    for (const name of [font.family, ...font.replaces]) byName.set(name.toLowerCase(), font);
}

/** The font for a CSS `font-family` value from any version of the app. Unknown families become the default font. */
export function resolveFontFamily(cssValue: string | undefined): FontFamily {
    const name = (cssValue ?? '').split(',')[0].trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase();
    return byName.get(name) ?? DEFAULT_FONT;
}

/** The file that shows a style. A style the font does not have falls back to its upright version. */
export function resolveFontFace(style: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontStyle'>): FontFaceFile {
    const font = resolveFontFamily(style.fontFamily);
    const isBold = style.fontWeight === 'bold';
    const isItalic = style.fontStyle === 'italic' && font.hasItalic;
    const suffix = `${isBold ? 'Bold' : ''}${isItalic ? 'Italic' : ''}` || 'Regular';
    return {
        family: font.family,
        cssWeight: isBold ? 700 : 400,
        fontStyle: isItalic ? 'italic' : 'normal',
        file: `${font.filePrefix}-${suffix}`,
    };
}

export function getFamilyFaces(font: FontFamily): FontFaceFile[] {
    const styles: FontStyle[] = font.hasItalic ? ['normal', 'italic'] : ['normal'];
    return styles.flatMap((fontStyle) => (['normal', 'bold'] as const).map(
        (fontWeight) => resolveFontFace({ fontFamily: font.cssValue, fontWeight, fontStyle }),
    ));
}

export const getWebFontUrl = (face: FontFaceFile): string => `${FONT_PATH_PREFIX}${FONT_VERSION}/${face.file}.woff2`;

/** Value for the canvas `font` property. Both renderers use it, so neither slants or thickens a font on its own. */
export function getCanvasFont(style: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontStyle'>, fontSizePx: number): string {
    const face = resolveFontFace(style);
    return `${face.fontStyle} ${face.cssWeight} ${fontSizePx}px ${resolveFontFamily(style.fontFamily).cssValue}`;
}

/** The files needed to lay out or draw these runs. */
export function getTextFaces(content: { runs: TextRun[]; defaultStyle: TextStyle; placeholderText?: string }): FontFaceFile[] {
    const faces = content.runs.map((run) => resolveFontFace({ ...content.defaultStyle, ...run.style }));
    faces.push(resolveFontFace(content.defaultStyle));
    return [...new Map(faces.map((face) => [face.file, face])).values()];
}
