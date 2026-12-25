import React, { useState } from 'react';
import type { ChainedCommands, Editor } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { createTextEditorExtensions } from '../../services/textEditorExtensions';
import type { TextContent } from '../../types';
import { useLargeFontLoading } from '../../hooks/useLargeFontLoading';
import { FONT_GROUPS, getLabelFontFamily, resolveFontFamily } from '../../utils/fonts';
import type { FontFamily } from '../../utils/fonts';
import { textContentToTiptapDoc, tiptapDocToTextRuns } from '../../utils/tiptapSerializer';
import { BottomSheet } from '../components/BottomSheet';
import { AlignIcon } from '../components/icons';
import { Swatches } from '../components/Swatches';
import { KeptSelection } from './keptSelection';

const TEXT_COLORS = ['#000000', '#ffffff', '#8a6d3b', '#b4442f', '#2f5d8a', '#4d6b4a'];
const MIN_FONT_SIZE_PT = 8;
const MAX_FONT_SIZE_PT = 96;
/** Chinese fonts have a row of their own, so that nobody has to scroll past the others. */
const [LATIN_FONTS, ...CHINESE_FONTS] = FONT_GROUPS;
const FONT_ROWS = [[LATIN_FONTS], CHINESE_FONTS];
const ALIGNMENTS = ['left', 'center', 'right'] as const;

interface TextSheetProps {
    content: TextContent;
    onChange: (updates: Partial<TextContent>) => void;
    onClose: () => void;
}

const hasSelection = (editor: Editor) => !editor.state.selection.empty;

/**
 * Text field with formatting. Formatting applies to the selected words, or to all text when nothing
 * is selected, because selecting is fiddly on a phone. The buttons take the focus, which closes the
 * keyboard and leaves more room for the page. The editor remembers the selection without it.
 */
export const TextSheet: React.FC<TextSheetProps> = ({ content, onChange, onClose }) => {
    const [extensions] = useState(() => [...createTextEditorExtensions(), KeptSelection]);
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

    const setFont = (font: FontFamily) => {
        if (!font.hasBold) toText((chain) => chain.unsetBold());
        if (!font.hasItalic) toText((chain) => chain.unsetItalic());
        setStyle(
            { fontFamily: font.cssValue },
            (chain) => chain.setFontFamily(font.cssValue),
            (chain) => chain.unsetFontFamily(),
        );
    };

    const activeFont = resolveFontFamily(format.fontFamily ?? defaultStyle.fontFamily);
    const fontLoading = useLargeFontLoading(activeFont);
    const subtitle = {
        loading: `Loading ${activeFont.label}…`,
        failed: `${activeFont.label} could not be loaded. Check your connection.`,
    };
    const fontSize = Math.round(format.fontSize ?? defaultStyle.fontSize);

    return (
        <BottomSheet title="Text" subtitle={fontLoading ? subtitle[fontLoading] : 'Select words to style only those'} onClose={onClose} isDocked testId="mobile-text-sheet">
            <EditorContent editor={editor} className="m-text-field" />
            <div className="m-text-tools">
                <button
                    type="button"
                    className={`m-chip${format.isBold ? ' active' : ''}`}
                    aria-label="Bold"
                    aria-pressed={format.isBold}
                    disabled={!activeFont.hasBold}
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
                    disabled={!activeFont.hasItalic}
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
            {FONT_ROWS.map((groups) => (
                <div key={groups[0].label} className="m-chips">
                    {groups.map(({ label, fonts }) => (
                        <React.Fragment key={label}>
                            <span className="m-chips-label">{label}</span>
                            {fonts.map((font) => (
                                <button
                                    key={font.id}
                                    type="button"
                                    className={`m-chip${font === activeFont ? ' active' : ''}`}
                                    style={{ fontFamily: getLabelFontFamily(font) }}
                                    aria-pressed={font === activeFont}
                                    onClick={() => setFont(font)}
                                    data-testid={`mobile-text-font-${font.id}`}
                                >
                                    {font.label}
                                </button>
                            ))}
                        </React.Fragment>
                    ))}
                </div>
            ))}
            <div>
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
