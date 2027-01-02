import { useCallback, useEffect, useRef, useState } from 'react';
import { useAddElement, useUpdateElement } from '../../states/albumStore';
import type { AlbumSettings, NormalizedRect, TextContent, TextPageElement } from '../../types';
import { fitText, isBlank, shrinkToFit } from '../../services/textFit';
import { resizeBox } from './boxSize';

interface Draft {
    spreadId: string;
    element: TextPageElement;
    /** The element as it is in the album. Null for text that is not in it yet. */
    saved: TextPageElement | null;
    /** As it was opened. Other widths start from here, so that going back to the first one changes nothing. */
    opened: TextPageElement;
    /** Box height to go back to when the text gets shorter again. */
    initialBox: NormalizedRect;
    /** Letter size that long text of a designed layout shrinks from. Null once the user picked a size. */
    maxFontSize: number | null;
}

/**
 * The text element being edited in the text sheet. Changes stay in a draft that the page shows, and
 * are saved together when editing ends, so one session is one undo step.
 */
export const useTextDraft = (
    settings: AlbumSettings | undefined,
    onEmptied: (spreadId: string, elementId: string) => void,
) => {
    const addElement = useAddElement();
    const updateElement = useUpdateElement();
    const [draft, setDraft] = useState<Draft | null>(null);
    const [isOpen, setIsOpen] = useState(false);
    // Typing is faster than rendering, and every change builds on the one before.
    const draftRef = useRef<Draft | null>(null);
    const needsMeasureRef = useRef(false);
    const measuringRef = useRef<Promise<void> | null>(null);

    const change = useCallback((next: Draft | null) => {
        draftRef.current = next;
        setDraft(next);
    }, []);

    /** Breaks the text into lines with the same layout engine as the desktop editor. */
    const measure = useCallback((): Promise<void> => {
        const run = async () => {
            while (needsMeasureRef.current && draftRef.current && settings) {
                needsMeasureRef.current = false;
                const { element, initialBox, maxFontSize } = draftRef.current;
                const { content } = element;
                const fitted = maxFontSize === null
                    ? await fitText(element, initialBox, settings)
                    : await shrinkToFit({
                        ...element,
                        box: initialBox,
                        content: { ...content, defaultStyle: { ...content.defaultStyle, fontSize: maxFontSize } },
                    }, settings);
                // Typed on, saved or closed in the meantime.
                if (needsMeasureRef.current || draftRef.current?.element !== element) continue;
                change({
                    ...draftRef.current,
                    element: fitted,
                });
            }
        };
        measuringRef.current ??= run()
            .catch((error) => console.error('Failed to lay out text:', error))
            .finally(() => {
                measuringRef.current = null;
            });
        return measuringRef.current;
    }, [change, settings]);

    const save = useCallback(() => {
        const current = draftRef.current;
        if (!current || current.element === current.saved || isBlank(current.element)) return;
        const { spreadId, element, saved } = current;
        if (saved) updateElement(spreadId, element.id, { content: element.content, box: element.box });
        else addElement(spreadId, element);
        draftRef.current = { ...current, saved: element };
    }, [addElement, updateElement]);

    const close = useCallback(() => {
        const current = draftRef.current;
        if (!current) return;
        save();
        // Empty text would stay behind as an invisible box, unless it is a layout's prompt.
        const { element, saved, spreadId } = current;
        if (saved && element !== saved && isBlank(element)) {
            if (element.content.placeholderText) {
                updateElement(spreadId, element.id, { content: element.content, box: element.box });
            } else {
                onEmptied(spreadId, element.id);
            }
        }
        change(null);
        setIsOpen(false);
    }, [change, onEmptied, save, updateElement]);

    const open = useCallback((spreadId: string, element: TextPageElement, isNew = false) => {
        close();
        change({
            spreadId,
            element,
            saved: isNew ? null : element,
            opened: element,
            initialBox: element.box,
            maxFontSize: element.layoutSlot ? element.content.defaultStyle.fontSize : null,
        });
        setIsOpen(true);
    }, [change, close]);

    const changeContent = useCallback((updates: Partial<TextContent>) => {
        const current = draftRef.current;
        if (!current) return;
        const isNewSize = !!updates.defaultStyle && updates.defaultStyle.fontSize !== current.element.content.defaultStyle.fontSize;
        change({
            ...current,
            maxFontSize: isNewSize ? null : current.maxFontSize,
            element: { ...current.element, content: { ...current.element.content, ...updates } },
        });
        needsMeasureRef.current = true;
        void measure();
    }, [change, measure]);

    /** The letters keep their size, and the box gets as high as its lines need. */
    const changeWidth = useCallback((pageShare: number) => {
        const current = draftRef.current;
        if (!current) return;
        const { opened, element } = current;
        const box = resizeBox({ ...opened, content: element.content }, 'width', pageShare);
        // Text in the middle or at the bottom of its box would move if the box got lower.
        const isAtTop = (element.content.placeholderVerticalAlign ?? 'top') === 'top';
        change({
            ...current,
            maxFontSize: null,
            initialBox: isAtTop && !isBlank(element) ? { ...box, y2: box.y1 } : box,
            element: { ...element, box: { ...element.box, x1: box.x1, x2: box.x2 } },
        });
        needsMeasureRef.current = true;
        void measure();
    }, [change, measure]);

    const finish = useCallback(async () => {
        const elementId = draftRef.current?.element.id;
        setIsOpen(false);
        await measure();
        // Other text may have been opened while waiting.
        if (draftRef.current?.element.id === elementId) close();
    }, [close, measure]);

    // Android may stop a page in the background without telling it.
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') save();
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [save]);

    // Leaving the spread with the Back button.
    const closeRef = useRef(close);
    useEffect(() => {
        closeRef.current = close;
    }, [close]);
    useEffect(() => () => closeRef.current(), []);

    return { draft, isOpen, open, changeContent, changeWidth, finish };
};

export type TextDraft = ReturnType<typeof useTextDraft>;
