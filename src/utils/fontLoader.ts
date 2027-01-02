/**
 * Loads the files of the font registry in the page, in workers and in the service worker.
 *
 * Text must never be measured or drawn before its font is loaded: browsers use another font until
 * then, with other widths.
 */
import { DEFAULT_FONT, FONT_FAMILIES, getBasicFaces, getFaceKey, getFallbackFaces, getFamilyFaces, getWebFontUrl, isLargeFace, isLargeFont, resolveFontFace } from './fonts';
import type { FontFaceFile } from './fonts';

/** Callers wait for fonts while they lay out or save text, so a stalled connection must not block them forever. */
const LOAD_TIMEOUT_MS = 15_000;
/** For Chinese fonts and emoji, which have up to 5 MB. */
const LARGE_LOAD_TIMEOUT_MS = 60_000;

export type FontFetcher = (url: string) => Promise<Response>;

/** TypeScript leaves out that a FontFaceSet can be changed. */
type FontSet = FontFaceSet & Set<FontFace>;

/** Pages keep their fonts on the document, workers on the global scope. */
const getFontSet = (): FontSet => {
    const scope = globalThis as unknown as { document?: { fonts: FontSet }; fonts?: FontSet };
    const fonts = scope.document?.fonts ?? scope.fonts;
    if (!fonts) throw new Error('This browser cannot load fonts');
    return fonts;
};

const registered = new Map<string, FontFace>();
const loading = new Map<string, Promise<void>>();

/**
 * Safari can't draw the format of the emoji font, and would show nothing. Without the font it uses
 * the emoji of the device. Workers can't ask for the format, so this goes by the browser's name.
 */
const canUse = (face: FontFaceFile): boolean => (
    !face.file.startsWith('emoji/') || !/AppleWebKit/.test(navigator.userAgent) || /Chrome\//.test(navigator.userAgent)
);

function register(face: FontFaceFile, source: string | ArrayBuffer): FontFace {
    const previous = registered.get(getFaceKey(face));
    if (previous) getFontSet().delete(previous);
    const fontFace = new FontFace(face.family, source, {
        weight: String(face.cssWeight),
        style: face.fontStyle,
        ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}),
        display: 'swap',
    });
    getFontSet().add(fontFace);
    registered.set(getFaceKey(face), fontFace);
    return fontFace;
}

const cssSource = (face: FontFaceFile) => `url(${getWebFontUrl(face)}) format("woff2")`;

/** Makes all fonts known to the page. The browser downloads a file only once some text uses it. */
export function registerPageFonts(): void {
    for (const face of [...getBasicFaces(), ...FONT_FAMILIES.filter(isLargeFont).flatMap(getFamilyFaces), ...getFallbackFaces()]) {
        if (canUse(face) && !registered.has(getFaceKey(face))) register(face, cssSource(face));
    }
    // The interface and labels drawn on the canvas use these right away.
    const { cssValue: fontFamily } = DEFAULT_FONT;
    loadFonts([resolveFontFace({ fontFamily }), resolveFontFace({ fontFamily, fontWeight: 'bold' })])
        .catch((error) => console.error('Failed to load the interface font:', error));
}

async function loadFace(face: FontFaceFile, fetcher?: FontFetcher): Promise<void> {
    if (fetcher) {
        const response = await fetcher(getWebFontUrl(face));
        if (!response.ok) throw new Error(`Failed to fetch font ${face.file} (${response.status})`);
        await register(face, await response.arrayBuffer()).load();
    } else {
        let fontFace = registered.get(getFaceKey(face));
        // A face that failed once never tries again, so replace it.
        if (!fontFace || fontFace.status === 'error') fontFace = register(face, cssSource(face));
        await fontFace.load();
    }
}

function withTimeout(promise: Promise<void>, face: FontFaceFile): Promise<void> {
    const timeoutMs = isLargeFace(face) ? LARGE_LOAD_TIMEOUT_MS : LOAD_TIMEOUT_MS;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`Loading font ${face.file} timed out`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

export const areFontsLoaded = (faces: FontFaceFile[]): boolean => (
    faces.every((face) => !canUse(face) || registered.get(getFaceKey(face))?.status === 'loaded')
);

/**
 * Resolves once all faces can be used. Rejects if one can't be loaded, for example when offline or too slow.
 * @param fetcher Needed in the service worker, whose own requests bypass its font cache.
 */
export async function loadFonts(faces: FontFaceFile[], fetcher?: FontFetcher): Promise<void> {
    await Promise.all(faces.map((face) => {
        if (areFontsLoaded([face])) return undefined;
        let promise = loading.get(getFaceKey(face));
        if (!promise) {
            promise = withTimeout(loadFace(face, fetcher), face).finally(() => loading.delete(getFaceKey(face)));
            loading.set(getFaceKey(face), promise);
        }
        return promise;
    }));
}
