import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import { FontSize } from '../extensions/tiptapFontSize';
import { getFontStack, resolveFontFamily } from '../utils/fonts';

/** Pasted text can come with any font. Only the app's own fonts look the same everywhere. */
const BundledFontFamily = FontFamily.extend({
    addGlobalAttributes() {
        return [{
            types: this.options.types,
            attributes: {
                fontFamily: {
                    default: null,
                    parseHTML: (element: HTMLElement) => (
                        element.style.fontFamily ? resolveFontFamily(element.style.fontFamily).cssValue : null
                    ),
                    renderHTML: (attributes: Record<string, string | null>) => (
                        attributes.fontFamily ? { style: `font-family: ${getFontStack(attributes.fontFamily)}` } : {}
                    ),
                },
            },
        }];
    },
});

export function createTextEditorExtensions() {
    return [
        StarterKit.configure({
            heading: false,
            blockquote: false,
            codeBlock: false,
            code: false,
            bulletList: false,
            orderedList: false,
            listItem: false,
            horizontalRule: false,
        }),
        Underline,
        TextStyle,
        Color,
        BundledFontFamily,
        FontSize,
    ];
}
