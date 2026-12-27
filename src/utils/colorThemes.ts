import type { AlbumSettings, PageElement, ShapeContent, TextPageElement, ThemeColor, ThemeRole } from '../types';
import { getShapeBorder } from './shapeUtils';

export interface ColorTheme {
    id: string;
    name: string;
    colors: Record<ThemeRole, string>;
}

/*
 * Without a theme, designed layouts have colors of their own. Papers and tints are light and panels
 * dark in every theme, so that text can be read whichever layout and theme come together.
 */
export const COLOR_THEMES: ColorTheme[] = [
    {
        id: 'coast', name: 'Coast',
        colors: {
            paper: '#f3efe6', tint: '#dde8ea', panel: '#2f5d73', accent: '#e08e6d', accent2: '#8fb8bf',
            ink: '#1f3440', detail: '#4a6470', onPanel: '#fbf7ee', panelDetail: '#f3d9b8',
        },
    },
    {
        id: 'sunset', name: 'Sunset',
        colors: {
            paper: '#fbf0e4', tint: '#f8ddd0', panel: '#9c3f2e', accent: '#e9a13b', accent2: '#d96c5a',
            ink: '#43241f', detail: '#8a4a36', onPanel: '#fff3e6', panelDetail: '#ffd9a6',
        },
    },
    {
        id: 'forest', name: 'Forest',
        colors: {
            paper: '#f1efe3', tint: '#dde5d3', panel: '#2f4a3a', accent: '#c08a3e', accent2: '#86a07a',
            ink: '#24332a', detail: '#55643f', onPanel: '#f4f0df', panelDetail: '#dcc68e',
        },
    },
    {
        id: 'blossom', name: 'Blossom',
        colors: {
            paper: '#fdf6f4', tint: '#fae3e3', panel: '#9a4359', accent: '#f0b7a8', accent2: '#a9c4a4',
            ink: '#4a2c35', detail: '#8c4a5c', onPanel: '#fff6f5', panelDetail: '#ffdfe0',
        },
    },
    {
        id: 'berry', name: 'Berry',
        colors: {
            paper: '#f8eef0', tint: '#f0d9df', panel: '#6b2743', accent: '#d98a9b', accent2: '#b9a3c9',
            ink: '#3a1a2a', detail: '#85405a', onPanel: '#fdf0f2', panelDetail: '#f2c4cc',
        },
    },
    {
        id: 'midnight', name: 'Midnight',
        colors: {
            paper: '#eef0f5', tint: '#d9deea', panel: '#1d2740', accent: '#c9a45c', accent2: '#7f8fb8',
            ink: '#1d2740', detail: '#55607d', onPanel: '#f5f2e8', panelDetail: '#e5cf9b',
        },
    },
    {
        id: 'mono', name: 'Black & White',
        colors: {
            paper: '#f5f5f3', tint: '#e4e4e1', panel: '#262626', accent: '#8a8a87', accent2: '#bdbdb9',
            ink: '#1f1f1f', detail: '#5c5c5a', onPanel: '#ffffff', panelDetail: '#cfcfcb',
        },
    },
];

type ThemeId = AlbumSettings['colorTheme'];

export const getColorTheme = (id: ThemeId): ColorTheme | undefined => COLOR_THEMES.find((theme) => theme.id === id);

export const resolveThemeColor = ({ role, own }: ThemeColor, id: ThemeId): string => getColorTheme(id)?.colors[role] ?? own;

const isSameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function recolorText(element: TextPageElement, from: string, to: string): TextPageElement {
    const { defaultStyle, runs } = element.content;
    return {
        ...element,
        content: {
            ...element.content,
            defaultStyle: { ...defaultStyle, fill: to },
            runs: runs.map((run) => (
                run.style?.fill && isSameColor(run.style.fill, from) ? { ...run, style: { ...run.style, fill: to } } : run
            )),
        },
    };
}

/** The elements that another theme changes. Colors that the user picked by hand stay. */
export function getRecoloredElements(elements: PageElement[], fromTheme: ThemeId, toTheme: ThemeId): PageElement[] {
    return elements.flatMap((element): PageElement[] => {
        if (!element.themeColor) return [];
        const from = resolveThemeColor(element.themeColor, fromTheme);
        const to = resolveThemeColor(element.themeColor, toTheme);
        if (isSameColor(from, to)) return [];
        if (element.type === 'text') {
            return isSameColor(element.content.defaultStyle.fill, from) ? [recolorText(element, from, to)] : [];
        }
        if (element.type !== 'shape') return [];
        const { content } = element;
        const border = getShapeBorder(content);
        if (!isSameColor(content.fill ?? border.color, from)) return [];
        const colored: ShapeContent = content.fill === null
            ? { ...content, border: { ...border, color: to } }
            : { ...content, fill: to };
        return [{ ...element, content: colored }];
    });
}
