import { useCallback, useEffect, useRef, useState } from 'react';
import { getTextLayoutMeasurementService } from '../../services/textLayoutMeasurementService';
import { useAddElement, useUpdateElement } from '../../states/albumStore';
import type { AlbumSettings, NormalizedRect, TextContent, TextPageElement } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';

interface Draft {
    spreadId: string;
    element: TextPageElement;
    /** The element as it is in the album. Null for text that is not in it yet. */
    saved: TextPageElement | null;
    /** Box height to go back to when the text gets shorter again. */
    initialBox: NormalizedRect;
}

const isBlank = (element: TextPageElement) => element.content.runs.every((run) => run.text.trim() === '');

/** Makes the box as tall as its text, and moves it up when that would run off the page. */
function growBox(box: NormalizedRect, height: number): NormalizedRect {
    const overflow = Math.max(0, box.y1 + height - 1);
    const y1 = box.y2 <= 1 ? Math.max(0, box.y1 - overflow) : box.y1;
    return { ...box, y1, y2: y1 + height };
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
                const { element, initialBox } = draftRef.current;
                const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
                const measured = await getTextLayoutMeasurementService().measureGrowingBox({
                    content: element.content,
                    boxWidthPx: (initialBox.x2 - initialBox.x1) * maxWidth,
                    boxHeightPx: (initialBox.y2 - initialBox.y1) * maxHeight,
                });
                // Typed on, saved or closed in the meantime.
                if (needsMeasureRef.current || draftRef.current?.element !== element) continue;
                change({
                    ...draftRef.current,
                    element: {
                        ...element,
                        box: growBox(initialBox, measured.heightPx / maxHeight),
                        content: { ...element.content, runs: measured.runs },
                    },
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
        change({ spreadId, element, saved: isNew ? null : element, initialBox: element.box });
        setIsOpen(true);
    }, [change, close]);

    const changeContent = useCallback((updates: Partial<TextContent>) => {
        const current = draftRef.current;
        if (!current) return;
        change({
            ...current,
            element: { ...current.element, content: { ...current.element.content, ...updates } },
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

    return { draft, isOpen, open, changeContent, finish };
};

export type TextDraft = ReturnType<typeof useTextDraft>;
