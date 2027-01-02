import React, { useState } from 'react';
import type { ChainedCommands, Editor } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { isAllTextSelected, rememberFont } from '../../services/albumFont';
import { createTextEditorExtensions } from '../../services/textEditorExtensions';
import { useAlbumId } from '../../states/albumStore';
import type { TextContent, TextPageElement } from '../../types';
import { useLargeFontLoading } from '../../hooks/useLargeFontLoading';
import { useUnsupportedCharacters } from '../../hooks/useUnsupportedCharacters';
import { getLabelFontFamily, resolveFontFamily } from '../../utils/fonts';
import type { FontFamily } from '../../utils/fonts';
import { textContentToTiptapDoc, tiptapDocToTextRuns } from '../../utils/tiptapSerializer';
import { BottomSheet } from '../components/BottomSheet';
import { AlignIcon, ChevronDownIcon } from '../components/icons';
import { Swatches } from '../components/Swatches';
import { FontSheet } from './FontSheet';
import { KeptSelection } from './keptSelection';
import { SizeSlider } from './SizeSlider';

const TEXT_COLORS = ['#000000', '#ffffff', '#8a6d3b', '#b4442f', '#2f5d8a', '#4d6b4a'];
const MIN_FONT_SIZE_PT = 8;
const MAX_FONT_SIZE_PT = 96;
const ALIGNMENTS = ['left', 'center', 'right'] as const;

interface TextSheetProps {
    element: TextPageElement;
    onChange: (updates: Partial<TextContent>) => void;
    /** As a share of the page. */
    onWidthChange: (pageShare: number) => void;
    onClose: () => void;
}

const hasSelection = (editor: Editor) => !editor.state.selection.empty;

/**
 * Text field with formatting. Formatting applies to the selected words, or to all text when nothing
 * is selected, because selecting is fiddly on a phone. The buttons take the focus, which closes the
 * keyboard and leaves more room for the page. The editor remembers the selection without it.
 */
export const TextSheet: React.FC<TextSheetProps> = ({ element, onChange, onWidthChange, onClose }) => {
    const { content } = element;
    const [extensions] = useState(() => [...createTextEditorExtensions(), KeptSelection]);
    const [initialDoc] = useState(() => textContentToTiptapDoc(content));
    const [isPickingFont, setIsPickingFont] = useState(false);
    const albumId = useAlbumId();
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
        if (albumId && (!hasSelection(editor) || isAllTextSelected(editor))) rememberFont(albumId, font);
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
    const unsupported = useUnsupportedCharacters(editor, defaultStyle);
    const subtitle = {
        loading: `Loading ${activeFont.label}…`,
        failed: `${activeFont.label} could not be loaded. Check your connection.`,
    };
    const fontSize = Math.round(format.fontSize ?? defaultStyle.fontSize);

    return (
        <>
            <BottomSheet title="Text" subtitle={fontLoading ? subtitle[fontLoading] : unsupported ? `${unsupported}. Only this device can export it.` : 'Select words to style only those'} onClose={onClose} isDocked testId="mobile-text-sheet">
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
                    <button
                        type="button"
                        className="m-font-button"
                        aria-haspopup="dialog"
                        aria-label={`Font: ${activeFont.label}`}
                        onClick={() => setIsPickingFont(true)}
                        data-testid="mobile-text-font"
                    >
                        <span className="m-font-name" style={{ fontFamily: getLabelFontFamily(activeFont) }}>{activeFont.label}</span>
                        <ChevronDownIcon />
                    </button>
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
                <div className="m-slider-pair">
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
                    <SizeSlider element={element} dimension="width" onChange={onWidthChange} testId="mobile-text-width" />
                </div>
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
            {isPickingFont && <FontSheet selected={activeFont} onSelect={setFont} onClose={() => setIsPickingFont(false)} />}
        </>
    );
};
