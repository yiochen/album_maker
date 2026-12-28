import React, { useRef } from 'react';
import { useLongPress } from '../hooks/useLongPress';
import type { PhotoTags } from '../hooks/usePhotoTags';
import type { PhotoOrder } from '../states/photoOrderStore';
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
    /** A button next to the order of the photos. */
    action?: React.ReactNode;
}

/** Switches tags on and off above a list of photos and chooses their order, on desktop and phones. */
export const TagBar: React.FC<TagBarProps> = ({ photoTags, selectedCount, onEdit, action }) => {
    const { tags, filter: { hiddenIds, onlyId }, visible, totalCount, toggle, toggleOnly, showAll, order, setOrder, stopLocating } = photoTags;
    const isFiltered = visible.length < totalCount;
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
            <div className="photo-order-row">
                <select
                    className="photo-order"
                    aria-label="Order of photos"
                    value={order}
                    onChange={(e) => setOrder(e.target.value as PhotoOrder)}
                    data-testid="photo-order"
                >
                    <option value="oldest">Oldest first</option>
                    <option value="imported">Latest import first</option>
                </select>
                {action}
            </div>
            <p className="photo-count" role="status" data-testid="photo-count">
                {isFiltered ? `Showing ${visible.length} of ${totalCount}` : `Showing all ${totalCount}`}
                {isFiltered && <button type="button" onClick={showAll} data-testid="tag-show-all">Show all</button>}
                {stopLocating && <button type="button" onClick={stopLocating} data-testid="stop-locating">Back to my view</button>}
            </p>
        </div>
    );
};
