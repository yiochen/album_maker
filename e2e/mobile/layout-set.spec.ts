import { getLayouts, LAYOUT_FRAME_COUNTS } from '../../src/services/layoutChoices';
import { countTemplateImageElements, createLayoutElements } from '../../src/services/templateLayout';
import { templates } from '../../src/templates';
import type { AlbumSettings, PageElement } from '../../src/types';
import { expect, test } from './fixtures';

/** Share of a page side by which frames may differ before two layouts look different. */
const ALIKE = 0.03;

const getPhotos = (elements: PageElement[]) => elements.filter(({ type }) => type === 'image');
const getStyle = (elements: PageElement[]) => getPhotos(elements).map(({ frameShape, rotation }) => [frameShape, rotation || 0]).join()
  + elements.filter(({ type }) => type === 'shape').length;

test.describe('The set of layouts', () => {
  test('every layout with a caption has one without, and IDs are unique', () => {
    const ids = templates.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const captioned = ids.filter((id) => id.endsWith('-caption'));
    expect(captioned.length).toBeGreaterThan(20);
    for (const id of captioned) {
      const twin = templates.find((template) => template.id === id.replace(/-caption$/, ''));
      expect(twin, id).toBeDefined();
      expect(countTemplateImageElements(twin!), id).toBe(countTemplateImageElements(templates.find((template) => template.id === id)!));
    }
  });

  for (const [name, pageWidth, pageHeight] of [['portrait', 8, 10], ['square', 8, 8], ['landscape', 12, 8]] as const) {
    const settings: AlbumSettings = { pageWidth, pageHeight, unit: 'inch', isSquare: pageWidth === pageHeight, maxPages: 100 };
    const layouts = LAYOUT_FRAME_COUNTS.flatMap((count) => getLayouts(count, settings));
    const draw = (template: (typeof layouts)[number]) => createLayoutElements(template, settings, 'left');

    test(`without a caption, photos on a ${name} page have the same space above and below`, () => {
      for (const template of layouts) {
        const elements = draw(template);
        // Quotes and stories are part of the design, and balance it.
        if (elements.some(({ type }) => type === 'text')) continue;
        const photos = getPhotos(elements);
        // The colored shadow sticks out at the bottom, and counts as part of the photo.
        const parts = template.id === 'art-color-echo' ? elements : photos;
        const above = Math.min(...parts.map(({ box }) => box.y1));
        const below = 1 - Math.max(...parts.map(({ box }) => box.y2));
        expect(Math.abs(above - below), template.id).toBeLessThan(0.001);
      }
    });

    test(`no two layouts for a ${name} page look alike`, () => {
      // Covers are left out: they may share a photo over the whole page, and differ in their text.
      for (const choices of LAYOUT_FRAME_COUNTS.map((count) => getLayouts(count, settings))) {
        expect(choices.length).toBeGreaterThan(1);
        const drawn = choices.map((template) => ({ id: template.id, elements: draw(template) }));
        drawn.forEach((a, index) => {
          for (const b of drawn.slice(index + 1)) {
            if (getStyle(a.elements) !== getStyle(b.elements)) continue;
            if (a.elements.some(({ type }) => type === 'text') !== b.elements.some(({ type }) => type === 'text')) continue;
            const other = getPhotos(b.elements);
            const difference = Math.max(...getPhotos(a.elements).flatMap(({ box }, photo) => (
              [(box.x1 - other[photo].box.x1) * 2, (box.x2 - other[photo].box.x2) * 2, box.y1 - other[photo].box.y1, box.y2 - other[photo].box.y2].map(Math.abs)
            )));
            expect(difference, `${a.id} and ${b.id}`).toBeGreaterThan(ALIKE);
          }
        });
      }
    });
  }
});
