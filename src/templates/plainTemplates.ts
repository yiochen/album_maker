/**
 * Plain layouts: photos in rows and columns on white paper.
 *
 * Every layout with a caption has a twin without one, where the photos take its place and all
 * margins are the same. To keep the list short, there are no mirrored layouts (the pickers can
 * mirror a page), and a shape that only suits some pages is offered only for those.
 */
import type { AspectRatioRange, BoxTemplate, PhysicalUnit, TemplateBranchNode, TemplateLeafNode, TemplateNode } from '../types';

const inch = (value: number): PhysicalUnit => ({ value, unit: 'in' });

/** The same on all sides, and for all plain layouts, so pages match each other. */
const MARGIN = 0.5;
const GAP = 0.12;
const BLEED_GAP = 0.03;
const CAPTION_HEIGHT = 0.4;

const ALL_PAGES: AspectRatioRange = {};
const PORTRAIT: AspectRatioRange = { max: 0.95 };
const PORTRAIT_OR_SQUARE: AspectRatioRange = { max: 1.15 };
const SQUARE_OR_WIDE: AspectRatioRange = { min: 0.95 };
const WIDE: AspectRatioRange = { min: 1.15 };

type Direction = TemplateBranchNode['direction'];
/** Builds a part of a layout with this much space between photos. */
type Part = (gap: number) => TemplateNode;

const photo = (share = 1, aspectRatio: number | null = null): Part => () => ({
  id: 'photo',
  nodeType: 'leaf',
  flexGrow: share,
  content: { type: 'image', aspectRatio, boxAlignment: 'center' },
});

const branch = (direction: Direction, share: number, parts: Part[]): Part => (gap) => ({
  id: direction,
  nodeType: 'branch',
  direction,
  flexGrow: share,
  gap: inch(gap),
  children: parts.map((part) => part(gap)),
});
const row = (share: number, ...parts: Part[]) => branch('row', share, parts);
const column = (share: number, ...parts: Part[]) => branch('column', share, parts);
const photos = (count: number) => Array.from({ length: count }, () => photo());

const space = (share: number): Part => () => ({ id: 'space', nodeType: 'branch', direction: 'column', flexGrow: share, children: [] });
/** Keeps photos from being stretched to the height of the page. */
const centered = (share: number, part: (share: number) => Part) => column(1, space(1), part(share), space(1));

const captionLeaf = (size: Pick<TemplateLeafNode, 'fixedHeight' | 'flexGrow' | 'padding'>): TemplateLeafNode => ({
  id: 'caption',
  nodeType: 'leaf',
  ...size,
  content: { type: 'text', horizontalAlign: 'left', verticalAlign: 'center', text: 'Photo caption' },
});

function template(id: string, name: string, validAspectRatio: AspectRatioRange, root: TemplateNode): BoxTemplate {
  return { id, name, pageContext: { defaultMargin: inch(0) }, validAspectRatio, root };
}

const onPaper = (margin: number, children: TemplateNode[]): TemplateNode => ({
  id: 'paper',
  nodeType: 'branch',
  direction: 'column',
  gap: inch(GAP),
  padding: { top: inch(margin), right: inch(margin), bottom: inch(margin), left: inch(margin) },
  children,
});

/** Photos up to the edges of the page. */
const bleed = (id: string, name: string, pages: AspectRatioRange, part: Part) => template(id, name, pages, part(BLEED_GAP));

/** The layout without and with a caption. */
const pair = (id: string, name: string, pages: AspectRatioRange, part: Part, margin = MARGIN): BoxTemplate[] => [
  template(id, name, pages, onPaper(margin, [part(GAP)])),
  template(`${id}-caption`, `${name} + Caption`, pages, onPaper(margin, [part(GAP), captionLeaf({ fixedHeight: inch(CAPTION_HEIGHT) })])),
];

export const plainTemplates: BoxTemplate[] = [
  bleed('one-image-full-bleed', 'Full Bleed', ALL_PAGES, photo()),
  ...pair('one-image-gallery-border', 'White Border', ALL_PAGES, photo(), 0.75),
  // The shape of most photos, so that these show all of them.
  ...pair('one-image-landscape', 'Landscape Photo', ALL_PAGES, photo(1, 4 / 3), 0.75),
  ...pair('one-image-portrait', 'Portrait Photo', SQUARE_OR_WIDE, photo(1, 3 / 4), 0.75),
  template('one-image-square', 'Square Photo', PORTRAIT, onPaper(1, [photo(1, 1)(GAP)])),

  bleed('two-image-full-bleed-vertical', 'Two Halves', ALL_PAGES, row(1, ...photos(2))),
  bleed('two-image-full-bleed-horizontal', 'Top And Bottom', ALL_PAGES, column(1, ...photos(2))),
  ...pair('two-image-side-by-side', 'Side By Side', PORTRAIT, centered(2.2, (share) => row(share, ...photos(2)))),
  ...pair('two-image-tall-pair', 'Tall Pair', SQUARE_OR_WIDE, row(1, ...photos(2))),
  ...pair('two-image-stacked', 'Stacked', PORTRAIT_OR_SQUARE, column(1, ...photos(2))),
  // The caption fills the corner next to the small photo, so the margins are even as it is.
  template('two-image-side-story', 'Photo And Story', ALL_PAGES, onPaper(MARGIN, [
    photo(1.7)(GAP),
    row(1, () => captionLeaf({ flexGrow: 1, padding: { right: inch(0.2) } }), photo(1.2))(GAP),
  ])),

  bleed('three-image-full-bleed-right-stack', 'Tall And Two', ALL_PAGES, row(1, photo(1.2), column(1, ...photos(2)))),
  bleed('three-image-full-bleed-wide-top', 'Wide And Two', ALL_PAGES, column(1, photo(1.15), row(1, ...photos(2)))),
  ...pair('three-image-right-stack', 'Tall And Two, Bordered', ALL_PAGES, row(1, photo(1.2), column(1, ...photos(2)))),
  ...pair('three-image-wide-top', 'Wide And Two, Bordered', ALL_PAGES, column(1, photo(1.15), row(1, ...photos(2)))),
  ...pair('three-image-bands', 'Three Bands', PORTRAIT, column(1, ...photos(3))),
  ...pair('three-image-columns', 'Three Columns', WIDE, row(1, ...photos(3))),

  bleed('four-image-full-bleed-grid', 'Four Quarters', ALL_PAGES, column(1, row(1, ...photos(2)), row(1, ...photos(2)))),
  bleed('four-image-full-bleed-hero-stack', 'Tall And Three', ALL_PAGES, row(1, photo(1.25), column(1, ...photos(3)))),
  ...pair('four-image-grid', 'Grid Of Four', ALL_PAGES, column(1, row(1, ...photos(2)), row(1, ...photos(2)))),
  ...pair('four-image-hero-stack', 'Tall And Three, Bordered', ALL_PAGES, row(1, photo(1.25), column(1, ...photos(3)))),
  ...pair('four-image-wide-top', 'Wide And Three', ALL_PAGES, column(1, photo(1.9), row(1, ...photos(3)))),

  bleed('five-image-full-bleed', 'Two Over Three', ALL_PAGES, column(1, row(1.4, ...photos(2)), row(1, ...photos(3)))),
  ...pair('five-image-two-over-three', 'Two Over Three, Bordered', ALL_PAGES, column(1, row(1.4, ...photos(2)), row(1, ...photos(3)))),
  ...pair('five-image-wide-top', 'Wide And Four', PORTRAIT, column(1, photo(1.8), row(1, ...photos(2)), row(1, ...photos(2)))),
  ...pair('five-image-hero-right', 'Tall And Four', SQUARE_OR_WIDE, row(1, column(1.7, row(1, ...photos(2)), row(1, ...photos(2))), photo())),

  bleed('six-image-full-bleed-tall', 'Six Tiles', PORTRAIT, column(1, row(1, ...photos(2)), row(1, ...photos(2)), row(1, ...photos(2)))),
  bleed('six-image-full-bleed-wide', 'Six Tiles', SQUARE_OR_WIDE, column(1, row(1, ...photos(3)), row(1, ...photos(3)))),
  ...pair('six-image-grid-tall', 'Grid Of Six', PORTRAIT, column(1, row(1, ...photos(2)), row(1, ...photos(2)), row(1, ...photos(2)))),
  ...pair('six-image-grid-wide', 'Grid Of Six', SQUARE_OR_WIDE, column(1, row(1, ...photos(3)), row(1, ...photos(3)))),
  ...pair('six-image-mosaic', 'Mosaic', ALL_PAGES, row(1, column(1.15, photo(2.1), row(1, ...photos(2))), column(1, ...photos(3)))),
  ...pair('six-image-pyramid', 'One, Two, Three', PORTRAIT_OR_SQUARE, column(1, photo(1.6), row(1.2, ...photos(2)), row(1, ...photos(3)))),

  bleed('seven-image-full-bleed', 'Two, Three, Two', ALL_PAGES, column(1, row(1.2, ...photos(2)), row(1, ...photos(3)), row(1.2, ...photos(2)))),
  ...pair('seven-image-rows', 'Two, Three, Two, Bordered', ALL_PAGES, column(1, row(1.2, ...photos(2)), row(1, ...photos(3)), row(1.2, ...photos(2)))),
  ...pair('seven-image-wide-top', 'Wide And Six', PORTRAIT_OR_SQUARE, column(1, photo(1.7), row(1, ...photos(3)), row(1, ...photos(3)))),

  ...pair('eight-image-rows', 'Three, Two, Three', ALL_PAGES, column(1, row(1, ...photos(3)), row(1.35, ...photos(2)), row(1, ...photos(3)))),
  ...pair('eight-image-grid', 'Grid Of Eight', PORTRAIT, column(1, ...Array.from({ length: 4 }, () => row(1, ...photos(2))))),
];
