import React from 'react';
import { isElementOnSide, type PageSide } from '../services/templateLayout';
import { isImageElement, isTextElement, type AlbumSettings, type PageElement, type ShapeContent, type TextContent, type TextStyle } from '../types';
import type { AssetSize } from '../utils/assets';
import { getFontStack } from '../utils/fonts';
import { getFrameBorderRadius } from '../utils/frameShape';
import { getImageBorder } from '../utils/propertyUtils';
import { resolveElementShadow } from '../utils/shadowPresets';
import { getShapeBorder, traceShapeSubpaths } from '../utils/shapeUtils';
import { CroppedImage } from './CroppedImage';

interface PageDrawingProps {
    /** Elements of the whole spread. Only those on `side` are drawn. */
    elements: PageElement[];
    side: PageSide;
    settings: Pick<AlbumSettings, 'pageWidth'>;
    /** Size in CSS px. */
    width: number;
    height: number;
    imageSize: AssetSize;
}

/** Smaller text than this can't be read anyway, and is drawn as a bar. */
const MIN_TEXT_PX = 4;

function getSvgPath({ subpaths }: ShapeContent, width: number, height: number): string {
    const parts: string[] = [];
    const add = (...values: (string | number)[]) => parts.push(values.join(' '));
    traceShapeSubpaths({
        moveTo: (x, y) => add('M', x, y),
        lineTo: (x, y) => add('L', x, y),
        bezierCurveTo: (...points) => add('C', ...points),
        ellipse: (x, y, rx, ry) => add('M', x - rx, y, 'A', rx, ry, 0, 1, 1, x + rx, y, 'A', rx, ry, 0, 1, 1, x - rx, y),
        closePath: () => add('Z'),
    }, subpaths, { left: 0, top: 0, width, height });
    return parts.join(' ');
}

const Shape: React.FC<{ content: ShapeContent; width: number; height: number; ppi: number }> = ({ content, width, height, ppi }) => {
    const border = getShapeBorder(content);
    return (
        <svg width={width} height={height} style={{ display: 'block', overflow: 'visible' }}>
            <path
                d={getSvgPath(content, width, height)}
                fill={content.fill ?? 'none'}
                fillRule={content.fillRule}
                stroke={border.widthPt > 0 ? border.color : 'none'}
                strokeWidth={(border.widthPt * ppi) / 72}
            />
        </svg>
    );
};

const getTextCss = (style: Partial<TextStyle>, ppi: number): React.CSSProperties => ({
    fontFamily: getFontStack(style.fontFamily),
    fontSize: style.fontSize && (style.fontSize * ppi) / 72,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    color: style.fill,
});

const VERTICAL_ALIGN = { top: 'flex-start', center: 'center', bottom: 'flex-end' };

const Text: React.FC<{ content: TextContent; ppi: number }> = ({ content, ppi }) => {
    const { defaultStyle, textAlign, lineHeight, placeholderVerticalAlign = 'top' } = content;
    const written = content.runs.some((run) => run.text.trim());
    const isReadable = Math.max(defaultStyle.fontSize, ...content.runs.map((run) => run.style?.fontSize ?? 0)) >= (MIN_TEXT_PX * 72) / ppi;
    const barAlign = { left: 'flex-start', center: 'center', right: 'flex-end' }[textAlign];
    return (
        <div
            style={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: VERTICAL_ALIGN[placeholderVerticalAlign],
                overflow: 'hidden',
                ...getTextCss(defaultStyle, ppi),
                lineHeight,
                textAlign,
                whiteSpace: 'pre-wrap',
            }}
        >
            {!isReadable && (
                <span style={{ alignSelf: barAlign, width: '70%', height: 2, borderRadius: 1, background: 'currentColor', opacity: 0.45 }} />
            )}
            {isReadable && (
                <div>
                    {written
                        ? content.runs.map((run, index) => (
                            <span key={index} style={getTextCss(run.style ?? {}, ppi)}>{run.text}</span>
                        ))
                        : content.placeholderText}
                </div>
            )}
        </div>
    );
};

/** Small DOM drawing of a page, for previews of layouts. Cheap enough to show dozens at once. */
export const PageDrawing: React.FC<PageDrawingProps> = ({ elements, side, settings, width, height, imageSize }) => {
    // Page sizes are inches for the canvas and the export too, see `calculateCanvasMaxDimensions`.
    const ppi = width / settings.pageWidth;
    return (
        <div style={{ position: 'relative', overflow: 'hidden', width, height, background: '#fff' }}>
            {elements.filter((element) => isElementOnSide(element, side)).map((element) => {
                const { x1, y1, x2, y2 } = element.box;
                const outerWidth = (x2 - x1) * 2 * width;
                const outerHeight = (y2 - y1) * height;
                const style: React.CSSProperties = {
                    position: 'absolute',
                    left: (x1 - (side === 'left' ? 0 : 0.5)) * 2 * width,
                    top: y1 * height,
                    width: outerWidth,
                    height: outerHeight,
                    transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                };
                const shadow = resolveElementShadow(element.shadowPreset, ppi);
                const shadowCss = shadow ? `${shadow.offsetXPx}px ${shadow.offsetYPx}px ${shadow.blurPx}px ${shadow.colorWithOpacity}` : undefined;

                if (isImageElement(element)) {
                    const border = getImageBorder(element.content);
                    const inset = (border.widthPt * ppi) / 72;
                    const innerWidth = Math.max(0, outerWidth - inset * 2);
                    const innerHeight = Math.max(0, outerHeight - inset * 2);
                    const isEmpty = element.content.isPlaceholder;
                    return (
                        <div
                            key={element.id}
                            style={{
                                ...style,
                                boxShadow: shadowCss,
                                background: inset > 0 ? border.color : undefined,
                                borderRadius: getFrameBorderRadius(element.frameShape, outerWidth, outerHeight, ppi),
                            }}
                        >
                            <div
                                style={{
                                    position: 'absolute',
                                    left: inset,
                                    top: inset,
                                    width: innerWidth,
                                    height: innerHeight,
                                    overflow: 'hidden',
                                    borderRadius: getFrameBorderRadius(element.frameShape, innerWidth, innerHeight, ppi),
                                    background: isEmpty ? '#c3cad4' : undefined,
                                    boxShadow: isEmpty ? 'inset 0 0 0 1px rgb(255 255 255 / 0.7)' : undefined,
                                }}
                            >
                                {!isEmpty && (
                                    <CroppedImage content={element.content} frameWidth={innerWidth} frameHeight={innerHeight} size={imageSize} />
                                )}
                            </div>
                        </div>
                    );
                }
                if (isTextElement(element)) {
                    return (
                        <div key={element.id} style={{ ...style, textShadow: shadowCss }}>
                            <Text content={element.content} ppi={ppi} />
                        </div>
                    );
                }
                return (
                    <div key={element.id} style={{ ...style, filter: shadowCss && `drop-shadow(${shadowCss})` }}>
                        <Shape content={element.content} width={outerWidth} height={outerHeight} ppi={ppi} />
                    </div>
                );
            })}
        </div>
    );
};
