/**
 * DraggablePoolImage - An image in the pool that can be dragged using @dnd-kit.
 *
 * This component wraps a pool image with the useDraggable hook, allowing it
 * to be dragged onto the canvas. The image stays in place while DragOverlay
 * (in DndWrapper) shows the visual preview.
 */
import React from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useImageVersion } from '../states/syncStore';
import type { PoolImage } from '../types';
import { assetUrl } from '../utils/assets';
import { scrollToMiddle } from '../utils/scrollToMiddle';

/**
 * Props for the DraggablePoolImage component.
 */
interface DraggablePoolImageProps {
    /** The image object to display and drag. */
    image: PoolImage;
    /** Whether the image is already used on a spread. */
    isUsed?: boolean;
    /** Whether the image is selected in the pool. */
    isSelected?: boolean;
    /** Whether the list was opened to find this image. */
    isLocated?: boolean;
    /** 1-based selection order when selected. */
    selectionOrder?: number;
    /** Click handler for pool selection. */
    onClick?: (event: React.MouseEvent<HTMLDivElement>, image: PoolImage) => void;
    /** Fired on a right click. */
    onShowDetails?: (image: PoolImage) => void;
}

export const DraggablePoolImage: React.FC<DraggablePoolImageProps> = ({
    image,
    isUsed = false,
    isSelected = false,
    isLocated = false,
    selectionOrder,
    onClick,
    onShowDetails,
}) => {
    const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
        id: image.id,
        data: image,
    });

    const setRef = React.useCallback((node: HTMLDivElement | null) => {
        setNodeRef(node);
        if (node && isLocated) scrollToMiddle(node);
    }, [isLocated, setNodeRef]);

    const imageVersion = useImageVersion();
    const pointerDownRef = React.useRef<{ x: number; y: number; multi: boolean } | null>(null);

    const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        pointerDownRef.current = {
            x: event.clientX,
            y: event.clientY,
            multi: event.metaKey || event.ctrlKey,
        };
    };

    const handleMouseUp = (event: React.MouseEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        const pointerDown = pointerDownRef.current;
        pointerDownRef.current = null;
        if (!pointerDown) return;

        const movedX = Math.abs(event.clientX - pointerDown.x);
        const movedY = Math.abs(event.clientY - pointerDown.y);
        const isClick = movedX < 4 && movedY < 4;
        if (!isClick) return;

        onClick?.(event, image);
    };

    const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        // On a Mac, this is a click that selects several images.
        if (event.ctrlKey || event.metaKey) return;
        onShowDetails?.(image);
    };

    return (
        <div
            ref={setRef}
            {...listeners}
            {...attributes}
            className={`pool-image${isUsed ? ' pool-image-used' : ''}${isSelected ? ' pool-image-selected' : ''}${isLocated ? ' pool-image-located' : ''}`}
            aria-current={isLocated || undefined}
            data-testid="pool-image"
            data-used={isUsed ? 'true' : 'false'}
            data-selected={isSelected ? 'true' : 'false'}
            style={{
                opacity: isDragging ? 0.5 : undefined,
                cursor: 'grab',
                position: 'relative',
            }}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onContextMenu={handleContextMenu}
        >
            <img
                key={imageVersion}
                src={assetUrl(image.assetId, 'thumb')}
                alt={image.filename}
                title={`${image.filename}\nRight-click for details`}
                loading="lazy"
                data-width-px={image.width}
                data-height-px={image.height}
            />
            {isSelected && selectionOrder !== undefined && (
                <div className="pool-image-selection-badge" data-testid="pool-image-selection-badge" aria-hidden="true">
                    {selectionOrder}
                </div>
            )}
            {image.video && <div className="pool-image-video-badge" role="img" aria-label="Video" data-testid="pool-image-video">▶</div>}
            {isUsed && (
                <div className="pool-image-used-badge" aria-hidden="true">
                    Used
                </div>
            )}
        </div>
    );
};
