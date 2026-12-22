import React, { useState } from 'react';
import type { ChainedCommands, Editor } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { createTextEditorExtensions } from '../../services/textEditorExtensions';
import type { TextContent } from '../../types';
import { FONT_OPTIONS } from '../../utils/textFonts';
import { textContentToTiptapDoc, tiptapDocToTextRuns } from '../../utils/tiptapSerializer';
import { BottomSheet } from '../components/BottomSheet';
import { AlignIcon } from '../components/icons';
import { Swatches } from '../components/Swatches';

const TEXT_COLORS = ['#000000', '#ffffff', '#8a6d3b', '#b4442f', '#2f5d8a', '#4d6b4a'];
const MIN_FONT_SIZE_PT = 8;
const MAX_FONT_SIZE_PT = 96;
const ALIGNMENTS = ['left', 'center', 'right'] as const;

interface TextSheetProps {
    content: TextContent;
    onChange: (updates: Partial<TextContent>) => void;
    onClose: () => void;
}

const hasSelection = (editor: Editor) => !editor.state.selection.empty;

/** Keeps the keyboard open: a press on a button would take the focus from the text. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/**
 * Text field with formatting. Formatting applies to the selected words, or to all text when nothing
 * is selected, because selecting is fiddly on a phone.
 */
export const TextSheet: React.FC<TextSheetProps> = ({ content, onChange, onClose }) => {
    const [extensions] = useState(createTextEditorExtensions);
    const [initialDoc] = useState(() => textContentToTiptapDoc(content));
    const { defaultStyle } = content;

    const report = (editor: Editor, style = defaultStyle) => {
        // Bold and italic live on the words, so that single words can go back to normal.
        const nextStyle = editor.isEmpty ? style : { ...style, fontWeight: 'normal' as const, fontStyle: 'normal' as const };
        onChange({ defaultStyle: nextStyle, runs: tiptapDocToTextRuns(editor.getJSON(), nextStyle) });
    };

    const editor = useEditor({
        extensions,
        content: initialDoc,
        autofocus: 'end',
        editorProps: {
            attributes: {
                'aria-label': 'Text',
                'aria-multiline': 'true',
                role: 'textbox',
                'data-testid': 'mobile-text-field',
            },
        },
        onCreate: ({ editor: created }) => {
            if (!created.isEmpty) return;
            const chain = created.chain();
            if (defaultStyle.fontWeight === 'bold') chain.setBold();
            if (defaultStyle.fontStyle === 'italic') chain.setItalic();
            chain.run();
        },
        onUpdate: ({ editor: updated }) => report(updated),
    });
    const format = useEditorState({
        editor,
        selector: ({ editor: current }) => {
            const attributes = current.getAttributes('textStyle') as Record<string, string | null | undefined>;
            return {
                isBold: current.isActive('bold'),
                isItalic: current.isActive('italic'),
                fontFamily: attributes.fontFamily,
                fontSize: attributes.fontSize ? parseFloat(attributes.fontSize) : null,
                color: attributes.color,
            };
        },
    });

    /** Runs a command on the selection, or on everything while keeping the cursor in place. */
    const toText = (command: (chain: ChainedCommands) => ChainedCommands) => {
        const { from, to } = editor.state.selection;
        if (hasSelection(editor) || editor.isEmpty) command(editor.chain()).run();
        else command(editor.chain().selectAll()).setTextSelection({ from, to }).run();
    };

    const setStyle = (
        style: Partial<TextContent['defaultStyle']>,
        set: (chain: ChainedCommands) => ChainedCommands,
        unset: (chain: ChainedCommands) => ChainedCommands,
    ) => {
        if (hasSelection(editor)) {
            toText(set);
            return;
        }
        // As the base style it also covers empty lines and whatever is typed next.
        toText(unset);
        report(editor, { ...defaultStyle, ...style });
    };

    const fontFamily = format.fontFamily ?? defaultStyle.fontFamily;
    const fontSize = Math.round(format.fontSize ?? defaultStyle.fontSize);

    return (
        <BottomSheet title="Text" subtitle="Select words to style only those" onClose={onClose} isDocked testId="mobile-text-sheet">
            <EditorContent editor={editor} className="m-text-field" />
            <div className="m-text-tools" onMouseDown={keepFocus}>
                <button
                    type="button"
                    className={`m-chip${format.isBold ? ' active' : ''}`}
                    aria-label="Bold"
                    aria-pressed={format.isBold}
                    onClick={() => toText((chain) => (format.isBold ? chain.unsetBold() : chain.setBold()))}
                    data-testid="mobile-text-bold"
                >
                    <strong>B</strong>
                </button>
                <button
                    type="button"
                    className={`m-chip${format.isItalic ? ' active' : ''}`}
                    aria-label="Italic"
                    aria-pressed={format.isItalic}
                    onClick={() => toText((chain) => (format.isItalic ? chain.unsetItalic() : chain.setItalic()))}
                    data-testid="mobile-text-italic"
                >
                    <em>I</em>
                </button>
                <span className="m-tool-gap" />
                {ALIGNMENTS.map((align) => (
                    <button
                        key={align}
                        type="button"
                        className={`m-chip${content.textAlign === align ? ' active' : ''}`}
                        aria-label={`Align ${align}`}
                        aria-pressed={content.textAlign === align}
                        onClick={() => onChange({ textAlign: align })}
                        data-testid={`mobile-text-align-${align}`}
                    >
                        <AlignIcon align={align} />
                    </button>
                ))}
            </div>
            <label className="m-slider">
                <span>Size</span>
                <input
                    type="range"
                    min={MIN_FONT_SIZE_PT}
                    max={MAX_FONT_SIZE_PT}
                    value={fontSize}
                    onChange={(e) => {
                        const size = Number(e.target.value);
                        setStyle({ fontSize: size }, (chain) => chain.setFontSize(`${size}pt`), (chain) => chain.unsetFontSize());
                    }}
                    data-testid="mobile-text-size"
                />
                <output>{fontSize} pt</output>
            </label>
            <div className="m-chips" onMouseDown={keepFocus}>
                {FONT_OPTIONS.map((font) => (
                    <button
                        key={font.value}
                        type="button"
                        className={`m-chip${font.value === fontFamily ? ' active' : ''}`}
                        style={{ fontFamily: font.value }}
                        aria-pressed={font.value === fontFamily}
                        onClick={() => setStyle(
                            { fontFamily: font.value },
                            (chain) => chain.setFontFamily(font.value),
                            (chain) => chain.unsetFontFamily(),
                        )}
                        data-testid={`mobile-text-font-${font.label.toLowerCase().replace(/\s+/g, '-')}`}
                    >
                        {font.label}
                    </button>
                ))}
            </div>
            <div onMouseDown={keepFocus}>
                <Swatches
                    label="Text color"
                    colors={TEXT_COLORS}
                    selected={format.color ?? defaultStyle.fill}
                    onSelect={(color) => setStyle(
                        { fill: color },
                        (chain) => chain.setColor(color),
                        (chain) => chain.unsetColor(),
                    )}
                    testId="mobile-text-color"
                />
            </div>
        </BottomSheet>
    );
};
