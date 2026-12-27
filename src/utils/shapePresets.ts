import type { ShapeBorder, ShapeCommand, ShapeContent, ShapeLayer } from '../types';
import { DEFAULT_SHAPE_FILL } from './shapeUtils';

export interface ShapePreset {
    id: string;
    label: string;
    content: ShapeContent;
}

function createBaseContent(partial: Omit<ShapeContent, 'fill' | 'border' | 'fillRule'>): ShapeContent {
    return {
        ...partial,
        fill: DEFAULT_SHAPE_FILL,
        fillRule: 'nonzero',
        border: {
            widthPt: 0,
            color: '#000000',
        },
    };
}

export const SHAPE_PRESETS: ShapePreset[] = [
    {
        id: 'rectangle',
        label: 'Rectangle',
        content: createBaseContent({
            subpaths: [
                {
                    closed: true,
                    commands: [
                        { op: 'moveTo', x: 0, y: 0 },
                        { op: 'lineTo', x: 1, y: 0 },
                        { op: 'lineTo', x: 1, y: 1 },
                        { op: 'lineTo', x: 0, y: 1 },
                        { op: 'closePath' },
                    ],
                },
            ],
        }),
    },
    {
        id: 'ellipse',
        label: 'Ellipse',
        content: createBaseContent({
            subpaths: [
                {
                    closed: true,
                    commands: [
                        { op: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5 },
                    ],
                },
            ],
        }),
    },
    {
        id: 'triangle',
        label: 'Triangle',
        content: createBaseContent({
            subpaths: [
                {
                    closed: true,
                    commands: [
                        { op: 'moveTo', x: 0.5, y: 0 },
                        { op: 'lineTo', x: 1, y: 1 },
                        { op: 'lineTo', x: 0, y: 1 },
                        { op: 'closePath' },
                    ],
                },
            ],
        }),
    },
];

export function getShapePresetById(id: string): ShapePreset | undefined {
    return SHAPE_PRESETS.find((preset) => preset.id === id);
}

/** Control point distance that makes a curve a quarter of a circle, as a share of the radius. */
const ROUND = 0.5523;

function getArchCommands(width: number, height: number): ShapeCommand[] {
    const rise = Math.min(1, width / 2 / height);
    return [
        { op: 'moveTo', x: 0, y: 1 },
        { op: 'lineTo', x: 0, y: rise },
        { op: 'curveTo', c1x: 0, c1y: rise * (1 - ROUND), c2x: 0.5 * (1 - ROUND), c2y: 0, x: 0.5, y: 0 },
        { op: 'curveTo', c1x: 0.5 * (1 + ROUND), c1y: 0, c2x: 1, c2y: rise * (1 - ROUND), x: 1, y: rise },
        { op: 'lineTo', x: 1, y: 1 },
        { op: 'closePath' },
    ];
}

/** A shape of a designed layout. */
export function createDesignShape(
    { shape, width, height }: Pick<ShapeLayer, 'shape' | 'width' | 'height'>,
    fill: string | null,
    border?: ShapeBorder,
): ShapeContent {
    const subpaths = shape === 'arch'
        ? [{ closed: true, commands: getArchCommands(width, height) }]
        : getShapePresetById(shape)!.content.subpaths;
    return { subpaths, fill, fillRule: 'nonzero', border: border ?? { widthPt: 0, color: '#000000' } };
}
