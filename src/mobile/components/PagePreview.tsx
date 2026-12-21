import React from 'react';
import { isElementOnSide, type PageSide } from '../../services/templateLayout';
import { isImageElement, isTextElement, type PageElement } from '../../types';
import type { AssetSize } from '../../utils/assets';
import { CroppedImage } from './CroppedImage';

interface PagePreviewProps {
    /** Elements of the whole spread. Only those on `side` are drawn. */
    elements: PageElement[];
    side: PageSide;
    /** Preview size in CSS px. */
    width: number;
    height: number;
    imageSize: AssetSize;
}

/** Small DOM drawing of a page's layout with its photos. Cheap enough to show dozens at once. */
export const PagePreview: React.FC<PagePreviewProps> = ({ elements, side, width, height, imageSize }) => (
    <div className="m-page-preview" style={{ width, height }}>
        {elements.filter((element) => isElementOnSide(element, side)).map((element) => {
            const { x1, y1, x2, y2 } = element.box;
            const frameWidth = (x2 - x1) * 2 * width;
            const frameHeight = (y2 - y1) * height;
            const isEmptyFrame = isImageElement(element) && element.content.isPlaceholder;
            return (
                <div
                    key={element.id}
                    className={`m-preview-${element.type}${isEmptyFrame ? ' empty' : ''}`}
                    style={{
                        left: (x1 - (side === 'left' ? 0 : 0.5)) * 2 * width,
                        top: y1 * height,
                        width: frameWidth,
                        height: frameHeight,
                    }}
                >
                    {isImageElement(element) && !isEmptyFrame && (
                        <CroppedImage content={element.content} frameWidth={frameWidth} frameHeight={frameHeight} size={imageSize} />
                    )}
                    {isTextElement(element) && <span />}
                </div>
            );
        })}
    </div>
);
