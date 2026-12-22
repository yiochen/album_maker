import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/** Keeps selected words marked while a styling button has the focus. The browser stops doing so. */
export const KeptSelection = Extension.create({
    name: 'keptSelection',
    addProseMirrorPlugins() {
        const { editor } = this;
        return [new Plugin({
            props: {
                decorations: ({ doc, selection }) => (
                    selection.empty || editor.isFocused
                        ? null
                        : DecorationSet.create(doc, [
                            Decoration.inline(selection.from, selection.to, { class: 'm-kept-selection' }),
                        ])
                ),
            },
        })];
    },
});
