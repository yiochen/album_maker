import type { ImageContent } from '../types';
import { assetUrl } from './assets';

/**
 * Select the most appropriate image URL for a render target PPI.
 * Keep this shared between editor (Fabric) and export (OffscreenCanvas)
 * so quality-tier behavior stays consistent.
 */
export function getImageUrlForPpi(content: ImageContent, ppi: number): string {
    if (!content.assetId) return '';
    if (ppi < 50) return assetUrl(content.assetId, 'thumb');
    if (ppi < 200) return assetUrl(content.assetId, 'preview');
    return assetUrl(content.assetId, 'full');
}
