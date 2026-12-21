import { countTemplateImageElements, isTemplateAspectRatioValid } from '../../services/templateLayout';
import { templates } from '../../templates';
import type { AlbumSettings, TemplateDefinition } from '../../types';

const templateSizes = templates.map((template) => ({ template, frameCount: countTemplateImageElements(template) }));

/** Frame counts that layouts exist for, smallest first. */
export const LAYOUT_FRAME_COUNTS = [...new Set(templateSizes.map(({ frameCount }) => frameCount))].sort((a, b) => a - b);
export const MAX_PHOTOS_PER_PAGE = LAYOUT_FRAME_COUNTS[LAYOUT_FRAME_COUNTS.length - 1];

export function getLayouts(frameCount: number, settings: AlbumSettings): TemplateDefinition[] {
    const pageAspectRatio = settings.pageWidth / settings.pageHeight;
    return templateSizes
        .filter((entry) => entry.frameCount === frameCount && isTemplateAspectRatioValid(entry.template, pageAspectRatio))
        .map(({ template }) => template);
}
