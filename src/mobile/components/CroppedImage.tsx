import React from 'react';
import { computeCoverPlacement } from '../../hooks/canvasImage/layout';
import { useImageVersion } from '../../states/syncStore';
import type { ImageContent } from '../../types';
import { assetUrl, type AssetSize } from '../../utils/assets';

interface CroppedImageProps {
    content: ImageContent;
    /** Frame size in CSS px. The parent has to be positioned and clip its overflow. */
    frameWidth: number;
    frameHeight: number;
    size: AssetSize;
}

/** A photo placed in its frame the way the canvas draws it: crop, zoom, rotation and flips. */
export const CroppedImage: React.FC<CroppedImageProps> = ({ content, frameWidth, frameHeight, size }) => {
    const imageVersion = useImageVersion();
    if (!content.assetId) return null;
    const src = assetUrl(content.assetId, size);
    const { originalWidth, originalHeight } = content;

    if (!originalWidth || !originalHeight) {
        return <img key={imageVersion} src={src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />;
    }

    const { cover, decomposition } = computeCoverPlacement(
        frameWidth, frameHeight, originalWidth, originalHeight, content.contentTransform,
    );
    const width = originalWidth * cover.scale;
    const height = originalHeight * cover.scale;
    return (
        <img
            key={imageVersion}
            src={src}
            alt=""
            draggable={false}
            style={{
                position: 'absolute',
                maxWidth: 'none',
                // Never stretch, even if the file's shape differs from the recorded size.
                objectFit: 'cover',
                width,
                height,
                left: cover.left + (cover.width - width) / 2,
                top: cover.top + (cover.height - height) / 2,
                transform: `rotate(${decomposition.angleDeg}deg) scaleX(${decomposition.flipX ? -1 : 1})`,
            }}
        />
    );
};
