import { countTemplateImageElements, isTemplateAspectRatioValid } from '../../services/templateLayout';
import { templates } from '../../templates';
import { isDesignedTemplate, type AlbumSettings, type TemplateDefinition } from '../../types';

const templateSizes = templates.map((template) => ({
    template,
    frameCount: countTemplateImageElements(template),
    isCover: isDesignedTemplate(template) && template.isCover,
}));

/** Frame counts that layouts exist for, smallest first. */
export const LAYOUT_FRAME_COUNTS = [...new Set(templateSizes.map(({ frameCount }) => frameCount))].sort((a, b) => a - b);
export const MAX_PHOTOS_PER_PAGE = LAYOUT_FRAME_COUNTS[LAYOUT_FRAME_COUNTS.length - 1];

function filterLayouts(settings: AlbumSettings, isWanted: (entry: (typeof templateSizes)[number]) => boolean): TemplateDefinition[] {
    const pageAspectRatio = settings.pageWidth / settings.pageHeight;
    return templateSizes
        .filter((entry) => isWanted(entry) && isTemplateAspectRatioValid(entry.template, pageAspectRatio))
        .map(({ template }) => template);
}

/** Layouts with a title, for the front of the book. */
export const getCovers = (settings: AlbumSettings) => filterLayouts(settings, (entry) => entry.isCover);

/** Layouts for inside the book. */
export function getLayouts(frameCount: number, settings: AlbumSettings): TemplateDefinition[] {
    return filterLayouts(settings, (entry) => entry.frameCount === frameCount && !entry.isCover);
}
