/**
 * The fonts text can use, and the only place that knows their names and files.
 *
 * Every environment that lays out or draws text uses these files, so a caption has the same line
 * breaks and looks the same everywhere. This module has no browser dependencies: Node can use it
 * with the TTF files in `fonts/`, or the WOFF2 files of Chinese fonts. Loading in browsers is in `fontLoader.ts`.
 */
import type { TextRun, TextStyle } from '../types';
import { hasCharacter, toUnicodeRange } from './fontCoverage';

/** Folder of the web fonts. Browsers cache them forever, so use a new one when a file changes. */
export const FONT_VERSION = 'v1';
export const FONT_PATH_PREFIX = '/fonts/';

export type FontWeight = NonNullable<TextStyle['fontWeight']>;
export type FontStyle = NonNullable<TextStyle['fontStyle']>;

/** One font file. */
export interface FontFaceFile {
    family: string;
    /** A range for a file that stands for every weight. */
    cssWeight: number | string;
    fontStyle: FontStyle;
    /** CSS `unicode-range`: browsers only download the file for these characters. */
    unicodeRange?: string;
    /** Path without extension, relative to `fonts/` for TTF and `public/fonts/<version>/` for WOFF2. */
    file: string;
}

/** Files can have several uses: a fallback font is there for two styles, and can also be a font to pick. */
export const getFaceKey = (face: FontFaceFile): string => [face.family, face.fontStyle, face.file].join();

/** Files with megabytes, which are only stored as WOFF2. */
export const isLargeFace = (face: FontFaceFile): boolean => /^(zh|emoji)\/.*-Regular$/.test(face.file);

/** The writing a font is made for. Chinese fonts have Latin letters too, but many have no Traditional characters. */
export type FontScript = 'latin' | 'chinese' | 'chinese-simplified';

export interface FontFamily {
    id: string;
    label: string;
    /** Name in CSS and canvas, and the start of `cssValue`. */
    family: string;
    /** What albums store in `fontFamily`. */
    cssValue: string;
    hasBold: boolean;
    hasItalic: boolean;
    /** Distance from the bottom of a line's glyph box up to its baseline, in em. */
    descentEm: number;
    filePrefix: string;
    /** System fonts that albums used before, and which this one replaces with the same metrics. */
    replaces: string[];
    script: FontScript;
}

// The replacements keep the baseline where the editor put it for the fonts they replace, so a
// caption does not move when it is edited again. The other values come from the font files.
const LEGACY_DESCENT_EM = 0.2;

/** All fonts, in the order the pickers show them. */
export const FONT_FAMILIES: FontFamily[] = [
    { id: 'inter', label: 'Inter', family: 'Inter', cssValue: 'Inter, sans-serif', hasBold: true, hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'inter/Inter', replaces: [], script: 'latin' },
    { id: 'arimo', label: 'Arimo', family: 'Arimo', cssValue: 'Arimo, sans-serif', hasBold: true, hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'arimo/Arimo', replaces: ['Arial', 'Helvetica'], script: 'latin' },
    { id: 'tinos', label: 'Tinos', family: 'Tinos', cssValue: 'Tinos, serif', hasBold: true, hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'tinos/Tinos', replaces: ['Times New Roman'], script: 'latin' },
    { id: 'cousine', label: 'Cousine', family: 'Cousine', cssValue: 'Cousine, monospace', hasBold: true, hasItalic: true, descentEm: LEGACY_DESCENT_EM, filePrefix: 'cousine/Cousine', replaces: ['Courier New'], script: 'latin' },
    // Gelasio's glyph box is taller than Georgia's. This value makes up for the difference.
    { id: 'gelasio', label: 'Gelasio', family: 'Gelasio', cssValue: 'Gelasio, serif', hasBold: true, hasItalic: true, descentEm: 0.267, filePrefix: 'gelasio/Gelasio', replaces: ['Georgia'], script: 'latin' },
    { id: 'playfair-display', label: 'Playfair Display', family: 'Playfair Display', cssValue: 'Playfair Display, serif', hasBold: true, hasItalic: true, descentEm: 0.251, filePrefix: 'playfair-display/PlayfairDisplay', replaces: [], script: 'latin' },
    { id: 'lora', label: 'Lora', family: 'Lora', cssValue: 'Lora, serif', hasBold: true, hasItalic: true, descentEm: 0.274, filePrefix: 'lora/Lora', replaces: [], script: 'latin' },
    { id: 'dancing-script', label: 'Dancing Script', family: 'Dancing Script', cssValue: 'Dancing Script, cursive', hasBold: true, hasItalic: false, descentEm: 0.28, filePrefix: 'dancing-script/DancingScript', replaces: [], script: 'latin' },
    { id: 'caveat', label: 'Caveat', family: 'Caveat', cssValue: 'Caveat, cursive', hasBold: true, hasItalic: false, descentEm: 0.3, filePrefix: 'caveat/Caveat', replaces: [], script: 'latin' },
    { id: 'lxgw-marker-gothic', label: '漫黑', family: 'LXGW Marker Gothic', cssValue: 'LXGW Marker Gothic, sans-serif', hasBold: false, hasItalic: false, descentEm: 0.198, filePrefix: 'zh/lxgw-marker-gothic/LXGWMarkerGothic', replaces: [], script: 'chinese' },
    { id: 'lxgw-wenkai', label: '文楷', family: 'LXGW WenKai TC', cssValue: 'LXGW WenKai TC, serif', hasBold: false, hasItalic: false, descentEm: 0.285, filePrefix: 'zh/lxgw-wenkai/LXGWWenKaiTC', replaces: [], script: 'chinese' },
    { id: 'wdxl-lubrifont', label: '滑油字', family: 'WDXL Lubrifont SC', cssValue: 'WDXL Lubrifont SC, sans-serif', hasBold: false, hasItalic: false, descentEm: 0.235, filePrefix: 'zh/wdxl-lubrifont/WDXLLubrifontSC', replaces: [], script: 'chinese' },
    { id: 'zcool-kuaile', label: '快乐体', family: 'ZCOOL KuaiLe', cssValue: 'ZCOOL KuaiLe, sans-serif', hasBold: false, hasItalic: false, descentEm: 0.12, filePrefix: 'zh/zcool-kuaile/ZCOOLKuaiLe', replaces: [], script: 'chinese-simplified' },
    { id: 'zcool-xiaowei', label: '小薇体', family: 'ZCOOL XiaoWei', cssValue: 'ZCOOL XiaoWei, serif', hasBold: false, hasItalic: false, descentEm: 0.12, filePrefix: 'zh/zcool-xiaowei/ZCOOLXiaoWei', replaces: [], script: 'chinese-simplified' },
    { id: 'long-cang', label: '龙藏体', family: 'Long Cang', cssValue: 'Long Cang, cursive', hasBold: false, hasItalic: false, descentEm: 0.12, filePrefix: 'zh/long-cang/LongCang', replaces: [], script: 'chinese-simplified' },
    { id: 'ma-shan-zheng', label: '马善政楷书', family: 'Ma Shan Zheng', cssValue: 'Ma Shan Zheng, cursive', hasBold: false, hasItalic: false, descentEm: 0.12, filePrefix: 'zh/ma-shan-zheng/MaShanZheng', replaces: [], script: 'chinese-simplified' },
    { id: 'zhi-mang-xing', label: '志莽行书', family: 'Zhi Mang Xing', cssValue: 'Zhi Mang Xing, cursive', hasBold: false, hasItalic: false, descentEm: 0.12, filePrefix: 'zh/zhi-mang-xing/ZhiMangXing', replaces: [], script: 'chinese-simplified' },
];

/** Whether a Chinese font lacks Traditional characters, which the pickers point out. */
export const isSimplifiedOnly = (font: FontFamily): boolean => font.script === 'chinese-simplified';

/** Chinese fonts have thousands of characters and take megabytes, so they are only loaded once text uses them. */
export const isLargeFont = (font: FontFamily): boolean => font.script !== 'latin';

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

/**
 * Fonts for characters that the font of a text lacks, in this order. Without them every device would
 * use its own, and the server has none.
 */
const EMOJI_FALLBACK = { family: 'Album Emoji', filePrefix: 'emoji/NotoColorEmoji' };
const CHINESE_FALLBACK = { family: 'Album Chinese', filePrefix: 'zh/lxgw-marker-gothic/LXGWMarkerGothic' };
const FALLBACKS = [
    // Joiners, variants, the digits of keys and the letters of flags are parts of emoji.
    { ...EMOJI_FALLBACK, unicodeRange: `${toUnicodeRange(EMOJI_FALLBACK.filePrefix, 0x2000)}, U+23, U+2A, U+30-39, U+200D, U+20E3, U+FE0F, U+E0020-E007F` },
    // Without letters and punctuation, which every font has. While a font loads, browsers would download this one for them.
    { ...CHINESE_FALLBACK, unicodeRange: 'U+370-1FFF, U+2070-10FFFF' },
];
type Fallback = typeof FALLBACKS[number];

/** One file stands for all styles, or browsers would slant and thicken it on their own. */
const getFallbackFace = ({ family, filePrefix, unicodeRange }: Fallback, fontStyle: FontStyle): FontFaceFile => (
    { family, cssWeight: '1 1000', fontStyle, file: `${filePrefix}-Regular`, unicodeRange }
);

export const getFallbackFaces = (): FontFaceFile[] => (
    FALLBACKS.flatMap((fallback) => [getFallbackFace(fallback, 'normal'), getFallbackFace(fallback, 'italic')])
);

const isFallbackFor = (fallback: Fallback, character: string): boolean => (
    character.codePointAt(0)! >= 0x370 && hasCharacter(fallback.filePrefix, character)
);

/** Line breaks are not drawn, and some characters only change the ones next to them. */
const isInvisible = (character: string): boolean => /[\p{Cc}\p{Default_Ignorable_Code_Point}]/u.test(character);

/** The fallback fonts that a text in this font needs. */
function findFallbacks(text: string, font: FontFamily): Fallback[] {
    const needed = new Set<Fallback>();
    for (const character of text) {
        // Asks for the emoji of a character that is also a plain symbol.
        if (character === '\uFE0F') needed.add(FALLBACKS[0]);
        if (isInvisible(character) || hasCharacter(font.filePrefix, character)) continue;
        const fallback = FALLBACKS.find((candidate) => isFallbackFor(candidate, character));
        if (fallback) needed.add(fallback);
    }
    return [...needed];
}

/** Characters that no font of the app can show. */
export function findUnsupportedCharacters(content: { runs: TextRun[]; defaultStyle: TextStyle }): string[] {
    const missing = content.runs.flatMap((run) => {
        const { filePrefix } = resolveFontFamily(run.style?.fontFamily ?? content.defaultStyle.fontFamily);
        return [...run.text].filter((character) => (
            !isInvisible(character) && !hasCharacter(filePrefix, character)
            && !FALLBACKS.some((fallback) => isFallbackFor(fallback, character))
        ));
    });
    return [...new Set(missing)];
}

/** CSS `font-family` for showing text. Albums store only `cssValue`. */
export function getFontStack(cssValue: string | undefined): string {
    const [family, ...generic] = resolveFontFamily(cssValue).cssValue.split(', ');
    return [family, ...FALLBACKS.map((fallback) => fallback.family), ...generic].join(', ');
}

/** The file that shows a style. A style the font does not have falls back to the closest one. */
export function resolveFontFace(style: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontStyle'>): FontFaceFile {
    const font = resolveFontFamily(style.fontFamily);
    const isBold = style.fontWeight === 'bold' && font.hasBold;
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
    const weights: FontWeight[] = font.hasBold ? ['normal', 'bold'] : ['normal'];
    return styles.flatMap((fontStyle) => weights.map(
        (fontWeight) => resolveFontFace({ fontFamily: font.cssValue, fontWeight, fontStyle }),
    ));
}

/** A small file with only the characters of a large font's label, for the pickers. */
export const getPreviewFace = (font: FontFamily): FontFaceFile => (
    { family: `${font.family} Preview`, cssWeight: 400, fontStyle: 'normal', file: `${font.filePrefix}-Preview` }
);

/** CSS `font-family` that shows a font's label in the font, without loading a large file. */
export const getLabelFontFamily = (font: FontFamily): string => (
    isLargeFont(font) ? getPreviewFace(font).family : font.cssValue
);

/** The files that every device should have, also for later use offline. */
export const getBasicFaces = (): FontFaceFile[] => [
    ...FONT_FAMILIES.flatMap((font) => (isLargeFont(font) ? [getPreviewFace(font)] : getFamilyFaces(font))),
    ...INTERFACE_FACES,
];

export const getWebFontUrl = (face: FontFaceFile): string => `${FONT_PATH_PREFIX}${FONT_VERSION}/${face.file}.woff2`;

/** Value for the canvas `font` property. Both renderers use it, so neither slants or thickens a font on its own. */
export function getCanvasFont(style: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontStyle'>, fontSizePx: number): string {
    const face = resolveFontFace(style);
    return `${face.fontStyle} ${face.cssWeight} ${fontSizePx}px ${getFontStack(style.fontFamily)}`;
}

/** The files needed to lay out or draw these runs. */
export function getTextFaces(content: { runs: TextRun[]; defaultStyle: TextStyle; placeholderText?: string }): FontFaceFile[] {
    const faces = [...content.runs, { text: content.placeholderText ?? '', style: undefined }].flatMap((run) => {
        const style = { ...content.defaultStyle, ...run.style };
        const face = resolveFontFace(style);
        const fallbacks = findFallbacks(run.text, resolveFontFamily(style.fontFamily));
        return [face, ...fallbacks.map((fallback) => getFallbackFace(fallback, face.fontStyle))];
    });
    return [...new Map(faces.map((face) => [getFaceKey(face), face])).values()];
}
