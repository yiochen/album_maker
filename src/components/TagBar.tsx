import React, { useRef } from 'react';
import { useLongPress } from '../hooks/useLongPress';
import type { PhotoTags } from '../hooks/usePhotoTags';
import type { PhotoTag } from '../types';

interface TagChipProps {
    tag: PhotoTag;
    state: 'on' | 'off' | 'only';
    onToggle: () => void;
    onOnly: () => void;
}

const TagChip: React.FC<TagChipProps> = ({ tag, state, onToggle, onOnly }) => {
    const pressHandlers = useLongPress(onToggle, onOnly);
    const isMouseRef = useRef(false);
    return (
        <button
            type="button"
            className={`tag-chip ${state}`}
            aria-pressed={state !== 'off'}
            title="Click to show or hide. Double-click to show only these."
            {...pressHandlers}
            onPointerDown={(e) => {
                isMouseRef.current = e.pointerType === 'mouse';
                pressHandlers.onPointerDown(e);
            }}
            // Its two clicks have cancelled each other out. Fingers hold instead.
            onDoubleClick={() => {
                if (isMouseRef.current) onOnly();
            }}
            data-testid="tag-chip"
            data-state={state}
        >
            {state === 'only' && 'Only '}{tag.name}
        </button>
    );
};

interface TagBarProps {
    photoTags: PhotoTags;
    /** How many photos would be tagged. */
    selectedCount: number;
    /** Opens the tags of the selected photos. Without it, tags can only be switched on and off. */
    onEdit?: () => void;
}

/** Switches tags on and off above a list of photos, on desktop and phones. */
export const TagBar: React.FC<TagBarProps> = ({ photoTags, selectedCount, onEdit }) => {
    const { tags, filter: { hiddenIds, onlyId }, hiddenCount, toggle, toggleOnly, showAll } = photoTags;
    return (
        <div className="tag-filter">
            <div className="tag-bar" role="group" aria-label="Show photos by tag" data-testid="tag-bar">
                {tags.map((tag) => (
                    <TagChip
                        key={tag.id}
                        tag={tag}
                        state={tag.id === onlyId ? 'only' : hiddenIds.includes(tag.id) ? 'off' : 'on'}
                        onToggle={() => toggle(tag.id)}
                        onOnly={() => toggleOnly(tag.id)}
                    />
                ))}
                {onEdit && (
                    <button type="button" className="tag-chip edit" onClick={onEdit} data-testid="edit-tags">
                        {selectedCount > 0 ? `＋ Tag (${selectedCount})` : 'Edit tags'}
                    </button>
                )}
            </div>
            {hiddenCount > 0 && (
                <p className="tag-hidden" role="status" data-testid="tag-hidden">
                    {hiddenCount} hidden
                    <button type="button" onClick={showAll} data-testid="tag-show-all">Show all</button>
                </p>
            )}
        </div>
    );
};
