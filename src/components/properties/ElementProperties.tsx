import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageElement, AlbumSettings } from '../../types';
import { isImageElement } from '../../types';
import { useAlbumImagePool } from '../../states/albumStore';
import { useLocatedPhotoStore } from '../../states/locatedPhotoStore';
import { useSetActiveSidePanelTab } from '../../states/uiStore';
import { applyRotate90, applyFlipH, applyFlipV, CONTENT_TRANSFORM_DEFAULTS } from '../../utils/orientationMatrix';
import {
    pxToUnit,
    calculateNewBoxPosition,
    calculateNewBoxSize,
    calculateNewZoomTransform,
    getImageBorder,
} from '../../utils/propertyUtils';
import { PropertySection } from '../common/PropertySection';
import { PanelPropertyRow } from '../common/PanelPropertyRow';
import { PanelActionButton } from '../common/PanelActionButton';
import { NumberInput } from '../common/NumberInput';
import { LockIcon } from '../icons/LockIcon';
import { UnlockIcon } from '../icons/UnlockIcon';
import { ZoomInIcon } from '../icons/ZoomInIcon';
import { ZoomOutIcon } from '../icons/ZoomOutIcon';
import { CenterContentIcon } from '../icons/CenterContentIcon';
import { FlipHorizontalIcon } from '../icons/FlipHorizontalIcon';
import { FlipVerticalIcon } from '../icons/FlipVerticalIcon';
import { RotateCwIcon } from '../icons/RotateCwIcon';
import { MoveForwardIcon } from '../icons/MoveForwardIcon';
import { MoveBackwardIcon } from '../icons/MoveBackwardIcon';
import { FilmIcon } from '../icons/FilmIcon';
import { SearchIcon } from '../icons/SearchIcon';
import { Modal } from '../Modal';
import { VideoFramePicker } from '../VideoFramePicker';
import { TrashIcon } from '../icons/TrashIcon';
import { APP_CONFIG } from '../../config';
import { FrameShapeSection } from './FrameShapeSection';
import { ShadowPresetSection } from './ShadowPresetSection';

interface ElementPropertiesProps {
    element: PageElement;
    settings: AlbumSettings;
    onUpdate: (updates: Partial<PageElement>, groupId?: string) => void;
    onDelete: () => void;
    canBringForward: boolean;
    canSendBackward: boolean;
    onBringForward: () => void;
    onSendBackward: () => void;
}

export const ElementProperties: React.FC<ElementPropertiesProps> = ({
    element,
    settings,
    onUpdate,
    onDelete,
    canBringForward,
    canSendBackward,
    onBringForward,
    onSendBackward,
}) => {
    // Hooks must be called unconditionally (React rules of hooks)
    const pool = useAlbumImagePool();
    const setActiveSidePanelTab = useSetActiveSidePanelTab();
    /** The element whose frame is being chosen. Selecting another one closes the dialog. */
    const [framedId, setFramedId] = useState<string | null>(null);

    // This component only handles image elements.
    // Text elements will be routed to TextElementProperties by the parent.
    if (!isImageElement(element)) {
        return null;
    }

    const imageContent = element.content;
    const currentZoom = imageContent.contentTransform?.zoom ?? 1;
    const imageBorder = getImageBorder(imageContent);

    const ppi = APP_CONFIG.PPI;
    const spreadWidth = settings.pageWidth * 2 * ppi;
    const spreadHeight = settings.pageHeight * ppi;

    const box = element.box;
    const currentWidthPx = (box.x2 - box.x1) * spreadWidth;
    const currentHeightPx = (box.y2 - box.y1) * spreadHeight;
    const currentXPx = box.x1 * spreadWidth;
    const currentYPx = box.y1 * spreadHeight;

    const widthInUnits = pxToUnit(currentWidthPx, settings.unit, ppi);
    const heightInUnits = pxToUnit(currentHeightPx, settings.unit, ppi);
    const xInUnits = pxToUnit(currentXPx, settings.unit, ppi);
    const yInUnits = pxToUnit(currentYPx, settings.unit, ppi);

    const handlePositionChange = (axis: 'x' | 'y', value: string) => {
        const newBox = calculateNewBoxPosition(
            axis,
            value,
            element.box,
            spreadWidth,
            spreadHeight,
            settings.unit,
            ppi
        );
        onUpdate({ box: newBox });
    };

    const handleSizeChange = (dimension: 'width' | 'height', value: string) => {
        const newBox = calculateNewBoxSize(
            dimension,
            value,
            element.box,
            spreadWidth,
            spreadHeight,
            settings.unit,
            imageContent.lockAspectRatio,
            ppi
        );
        onUpdate({ box: newBox });
    };

    const handleAspectRatioToggle = () => {
        onUpdate({ content: { ...imageContent, lockAspectRatio: !imageContent.lockAspectRatio } });
    };

    const sourceImage = pool.find(img =>
        img.sourceId === imageContent.sourceId &&
        img.sourceImageId === imageContent.sourceImageId
    );

    const handleZoomChange = (value: number) => {
        const newTransform = calculateNewZoomTransform(
            value,
            imageContent.contentTransform,
            currentWidthPx,
            currentHeightPx,
            sourceImage?.width,
            sourceImage?.height
        );

        onUpdate({
            content: { ...imageContent, contentTransform: newTransform },
        });
    };

    const handleCenterContent = () => {
        const defaults = {
            zoom: 1,
            panX: 0.5,
            panY: 0.5,
        };

        onUpdate({
            content: {
                ...imageContent,
                contentTransform: {
                    ...defaults,
                    ...(imageContent.contentTransform || {}),
                    panX: 0.5,
                    panY: 0.5,
                },
            },
        });
    };

    const handleRotate90 = () => {
        const ct = imageContent.contentTransform ?? CONTENT_TRANSFORM_DEFAULTS;
        const newCt = applyRotate90(ct);
        onUpdate({ content: { ...imageContent, contentTransform: newCt } });
    };

    const handleFlipH = () => {
        const ct = imageContent.contentTransform ?? CONTENT_TRANSFORM_DEFAULTS;
        const newCt = applyFlipH(ct);
        onUpdate({ content: { ...imageContent, contentTransform: newCt } });
    };

    const handleFlipV = () => {
        const ct = imageContent.contentTransform ?? CONTENT_TRANSFORM_DEFAULTS;
        const newCt = applyFlipV(ct);
        onUpdate({ content: { ...imageContent, contentTransform: newCt } });
    };

    const handleBorderWidthChange = (value: string) => {
        const widthPt = Math.max(0, Math.min(72, parseFloat(value) || 0));
        onUpdate({
            content: {
                ...imageContent,
                border: {
                    color: imageBorder.color,
                    widthPt,
                },
            },
        });
    };

    const handleBorderColorChange = (value: string) => {
        onUpdate({
            content: {
                ...imageContent,
                border: {
                    color: value,
                    widthPt: imageBorder.widthPt,
                },
            },
        });
    };

    return (
        <>
            <PropertySection title={`Size (${settings.unit})`}>
                <div className="property-size-grid">
                    <span className="property-label">Width</span>
                    <div className="aspect-lock-cell">
                        <button
                            type="button"
                            className="aspect-lock-button"
                            onClick={handleAspectRatioToggle}
                            aria-label={imageContent.lockAspectRatio ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                            aria-pressed={imageContent.lockAspectRatio || false}
                            title={imageContent.lockAspectRatio ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                        >
                            {imageContent.lockAspectRatio ? <LockIcon /> : <UnlockIcon />}
                        </button>
                    </div>
                    <NumberInput
                        className="property-input property-size-input"
                        value={widthInUnits}
                        onChange={(val) => handleSizeChange('width', val)}
                        step={0.1}
                        immediate={true}
                    />
                    <span className="property-label">Height</span>
                    <NumberInput
                        className="property-input property-size-input"
                        value={heightInUnits}
                        onChange={(val) => handleSizeChange('height', val)}
                        step={0.1}
                        immediate={true}
                    />
                </div>
            </PropertySection>

            <PropertySection title={`Position (${settings.unit})`}>
                <PanelPropertyRow label="X">
                    <NumberInput
                        className="property-input"
                        value={xInUnits}
                        onChange={(val) => handlePositionChange('x', val)}
                        step={0.1}
                        immediate={true}
                    />
                </PanelPropertyRow>
                <PanelPropertyRow label="Y">
                    <NumberInput
                        className="property-input"
                        value={yInUnits}
                        onChange={(val) => handlePositionChange('y', val)}
                        step={0.1}
                        immediate={true}
                    />
                </PanelPropertyRow>
            </PropertySection>

            <PropertySection title="Border">
                <PanelPropertyRow label="Width (pt)">
                    <NumberInput
                        className="property-input"
                        value={imageBorder.widthPt}
                        onChange={handleBorderWidthChange}
                        step={0.5}
                        min={0}
                        max={72}
                        precision={1}
                        data-testid="image-border-width-input"
                    />
                </PanelPropertyRow>
                <PanelPropertyRow label="Color">
                    <input
                        type="color"
                        className="property-color-input"
                        value={imageBorder.color}
                        onChange={(e) => handleBorderColorChange(e.target.value)}
                        data-testid="image-border-color-input"
                    />
                </PanelPropertyRow>
            </PropertySection>

            <FrameShapeSection element={element} onUpdate={onUpdate} />
            <ShadowPresetSection element={element} onUpdate={onUpdate} />

            <PropertySection title="Actions">
                <div className="image-action-grid">
                    {imageContent.video && (
                        <PanelActionButton
                            title="Choose a frame of the video"
                            onClick={() => setFramedId(element.id)}
                            icon={<FilmIcon />}
                            label="Choose frame"
                        />
                    )}
                    {sourceImage && (
                        <PanelActionButton
                            title="Show it among the photos taken before and after it"
                            onClick={() => {
                                useLocatedPhotoStore.getState().locate(sourceImage);
                                setActiveSidePanelTab('images');
                            }}
                            icon={<SearchIcon />}
                            label="Find in images"
                        />
                    )}
                    <PanelActionButton
                        title="Zoom in"
                        onClick={() => handleZoomChange(currentZoom + 0.1)}
                        disabled={currentZoom >= 3}
                        icon={<ZoomInIcon />}
                        label="Zoom in"
                    />
                    <PanelActionButton
                        title="Zoom out"
                        onClick={() => handleZoomChange(currentZoom - 0.1)}
                        disabled={currentZoom <= 1}
                        icon={<ZoomOutIcon />}
                        label="Zoom out"
                    />
                    <PanelActionButton
                        title="Center content"
                        onClick={handleCenterContent}
                        icon={<CenterContentIcon />}
                        label="Center content"
                    />
                    <PanelActionButton
                        title="Flip horizontal"
                        onClick={handleFlipH}
                        icon={<FlipHorizontalIcon />}
                        label="Flip horizontal"
                    />
                    <PanelActionButton
                        title="Flip vertical"
                        onClick={handleFlipV}
                        icon={<FlipVerticalIcon />}
                        label="Flip vertical"
                    />
                    <PanelActionButton
                        title="Rotate 90°"
                        onClick={handleRotate90}
                        icon={<RotateCwIcon />}
                        label="Rotate 90°"
                    />
                    <PanelActionButton
                        title="Bring forward"
                        onClick={onBringForward}
                        disabled={!canBringForward}
                        icon={<MoveForwardIcon />}
                        label="Bring forward"
                    />
                    <PanelActionButton
                        title="Send backward"
                        onClick={onSendBackward}
                        disabled={!canSendBackward}
                        icon={<MoveBackwardIcon />}
                        label="Send backward"
                    />
                    <PanelActionButton
                        title="Delete"
                        onClick={onDelete}
                        icon={<TrashIcon style={{ color: 'var(--color-error, #e53935)' }} />}
                        label="Delete"
                        className="image-action-delete"
                    />
                </div>
            </PropertySection>
            {imageContent.video && framedId === element.id && createPortal(
                <Modal title="Choose a frame" onClose={() => setFramedId(null)}>
                    <VideoFramePicker element={element} video={imageContent.video} onChosen={() => setFramedId(null)} />
                </Modal>,
                document.body,
            )}
        </>
    );
};
