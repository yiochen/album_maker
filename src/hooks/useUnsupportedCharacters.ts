import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import type { TextStyle } from '../types';
import { findUnsupportedCharacters } from '../utils/fonts';
import { tiptapDocToTextRuns } from '../utils/tiptapSerializer';

const MAX_SHOWN = 5;

/** A warning about characters that only the fonts of this device have, which the server can't export. */
export function useUnsupportedCharacters(editor: Editor | null, defaultStyle: Required<TextStyle>): string | null {
    const characters = useEditorState({
        editor,
        selector: ({ editor: current }) => (current
            ? findUnsupportedCharacters({ defaultStyle, runs: tiptapDocToTextRuns(current.getJSON(), defaultStyle) }).slice(0, MAX_SHOWN).join(' ')
            : ''),
    });
    return characters ? `No font for ${characters}` : null;
}
