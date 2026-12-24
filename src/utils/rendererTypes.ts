import type { ImageContent } from '../types';

export interface InteractivityOptions {
    zoom: number;
    showPageSeam?: boolean;
    /** Text Page Element hidden beneath the active DOM editing overlay. */
    hiddenTextElementId?: string | null;
    onContentTransformChange?: (elementId: string, contentTransform: ImageContent['contentTransform']) => void;
}

export interface BaseRenderOptions {
    ppi: number;
}

export interface FabricRenderOptions extends BaseRenderOptions {
    /** Photos that failed to load are tried again when this changes. */
    imageVersion?: number;
    interactivityOptions?: InteractivityOptions;
}

export interface OffscreenRenderOptions extends BaseRenderOptions {
    format: 'png' | 'jpeg';
    quality: number;
    splitPage?: 'left' | 'right';
    /**
     * Optional custom fetcher.
     * Use this when rendering from within contexts where regular fetch() 
     * might bypass interceptors (e.g., inside a Service Worker calling itself).
     */
    customFetch?: (input: string | Request | URL, init?: RequestInit) => Promise<Response>;
}
