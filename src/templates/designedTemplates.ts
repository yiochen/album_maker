/**
 * Layouts that are designed as a whole: photos, color, lines and type on top of each other.
 *
 * Sizes follow from the page, so every design works on portrait, square and landscape pages. Keep
 * layers on the page, since one that sticks out counts as being on both pages. Text boxes leave
 * room for a second line, and a title comes before its subtitle.
 *
 * A design with a caption below its photos comes in two versions (`pair`). Without the caption, the
 * photos are placed again, so the space above and below them is the same.
 */
import type { DesignColor, DesignedTemplate, DesignLayer, PhotoLayer, ShapeLayer, TextLayer, ThemeColor, ThemeRole } from '../types';

const color = (role: ThemeRole, own: string): ThemeColor => ({ role, own });

/** Page colors, from light to bold. Text on them has to be `INK` or `BROWN`, or `ON_…` for bold ones. */
const CREAM = color('paper', '#f6f0e4');
const BLUSH = color('tint', '#f1ddd3');
const SAGE = color('panel', '#7f9079');
const TERRACOTTA = color('panel', '#b5583a');
const NAVY = color('panel', '#22304a');
const KRAFT = color('panel', '#cdb08a');
const BLACK = color('panel', '#1c1d22');
const MUSTARD = color('panel', '#dba63f');

const INK = color('ink', '#2b2a28');
const BROWN = color('detail', '#6d5a37');
const GOLD = color('detail', '#b89455');
const ON_BOLD = color('onPanel', '#f6f0e4');
const ON_KRAFT = color('onPanel', '#4d3b24');
const ON_MUSTARD = color('onPanel', '#2b2a28');

const MUSTARD_ACCENT = color('accent', '#dba63f');
const TERRACOTTA_ACCENT = color('accent2', '#b5583a');
const SAGE_ACCENT = color('accent2', '#7f9079');

/** The same in every theme: print borders, and text on photos. */
const WHITE = '#ffffff';
const PRINT_BORDER = '#f6f0e4';
const BOOTH_STRIP = '#1c1d22';
const WALL_FRAME = '#2b2a28';

const PLAYFAIR = 'playfair-display';
const LORA = 'lora';
const INTER = 'inter';
const CAVEAT = 'caveat';
const SCRIPT = 'dancing-script';

interface Page {
  /** Width, height and the shorter of both, in inches. */
  w: number;
  h: number;
  m: number;
  isWide: boolean;
}

type Place = [x: number, y: number, width: number, height: number];
const at = ([x, y, width, height]: Place) => ({ x, y, width, height });

const photo = (place: Place, style: Partial<PhotoLayer> = {}): PhotoLayer => ({ type: 'photo', ...at(place), ...style });
const shape = (kind: ShapeLayer['shape'], place: Place, fill: DesignColor | null, style: Partial<ShapeLayer> = {}): ShapeLayer => (
  { type: 'shape', shape: kind, ...at(place), fill, ...style }
);
const block = (place: Place, fill: DesignColor | null, style: Partial<ShapeLayer> = {}) => shape('rectangle', place, fill, style);
const paper = ({ w, h }: Page, fill: DesignColor) => block([0, 0, w, h], fill);
/** A thin horizontal line. */
const rule = (x: number, y: number, width: number, fill: DesignColor) => block([x, y, width, 0.014], fill);

/** `size` is the letter height as a share of the page's shorter side. */
const text = (
  slot: TextLayer['slot'], prompt: string, page: Page, place: Place, font: string, size: number, color: DesignColor,
  style: Partial<TextLayer> = {},
): TextLayer => ({
  type: 'text',
  slot,
  text: prompt,
  ...at(place),
  font,
  sizePt: Math.max(7, Math.round(size * page.m * 72)),
  color,
  horizontalAlign: 'center',
  verticalAlign: 'center',
  ...style,
});

const title = (page: Page, place: Place, font: string, size: number, color: DesignColor, style?: Partial<TextLayer>) => (
  text('title', 'Album title', page, place, font, size, color, style)
);
const subtitle = (page: Page, place: Place, font: string, size: number, color: DesignColor, style?: Partial<TextLayer>) => (
  text('subtitle', 'Place or year', page, place, font, size, color, style)
);
const caption = (page: Page, place: Place, font: string, size: number, color: DesignColor, style?: Partial<TextLayer>) => (
  text('caption', 'Photo caption', page, place, font, size, color, style)
);

/** Turns layers together around the middle of the first one, like things glued to each other. */
function tilt<T extends DesignLayer>(degrees: number, layers: T[]): T[] {
  const [{ x, y, width, height }] = layers;
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const angle = (degrees * Math.PI) / 180;
  return layers.map((layer) => {
    const dx = layer.x + layer.width / 2 - centerX;
    const dy = layer.y + layer.height / 2 - centerY;
    return {
      ...layer,
      x: centerX + dx * Math.cos(angle) - dy * Math.sin(angle) - layer.width / 2,
      y: centerY + dx * Math.sin(angle) + dy * Math.cos(angle) - layer.height / 2,
      rotation: (layer.rotation ?? 0) + degrees,
    };
  });
}

function design(id: string, name: string, isCover: boolean, getLayers: (page: Page) => DesignLayer[]): DesignedTemplate {
  return {
    id,
    name,
    isCover,
    validAspectRatio: {},
    getLayers: ({ width: w, height: h }) => getLayers({ w, h, m: Math.min(w, h), isWide: w / h > 1.15 }),
  };
}
const cover = (id: string, name: string, getLayers: (page: Page) => DesignLayer[]) => design(id, name, true, getLayers);
const inside = (id: string, name: string, getLayers: (page: Page) => DesignLayer[]) => design(id, name, false, getLayers);
const pair = (id: string, name: string, getLayers: (page: Page, hasCaption: boolean) => DesignLayer[]) => [
  inside(id, name, (page) => getLayers(page, false)),
  inside(`${id}-caption`, `${name} + Caption`, (page) => getLayers(page, true)),
];

const covers: DesignedTemplate[] = [
  cover('cover-full-photo', 'Full Photo', (page) => {
    const { w, h, m } = page;
    return [
      photo([0, 0, w, h]),
      title(page, [0.08 * w, 0.56 * h, 0.84 * w, 0.27 * h], PLAYFAIR, 0.11, WHITE, {
        horizontalAlign: 'left', verticalAlign: 'bottom', isBold: true, shadowPreset: 'lifted',
      }),
      block([0.08 * w, 0.85 * h, 0.12 * m, 0.03], WHITE),
      subtitle(page, [0.08 * w, 0.87 * h, 0.84 * w, 0.06 * h], INTER, 0.026, WHITE, { horizontalAlign: 'left', shadowPreset: 'lifted' }),
    ];
  }),
  cover('cover-arch', 'Arched Window', (page) => {
    const { w, h, m } = page;
    const height = 0.6 * h;
    const width = Math.min(0.62 * w, height * 0.82);
    const x = (w - width) / 2;
    const y = 0.09 * h;
    const gap = 0.018 * m;
    return [
      paper(page, CREAM),
      shape('arch', [x - gap, y - gap, width + gap * 2, height + gap * 2], null, { border: { widthPt: 1, color: GOLD } }),
      photo([x, y, width, height], { frameShape: 'arch' }),
      title(page, [0.08 * w, 0.725 * h, 0.84 * w, 0.14 * h], PLAYFAIR, 0.08, INK, { isItalic: true }),
      subtitle(page, [0.15 * w, 0.87 * h, 0.7 * w, 0.05 * h], INTER, 0.022, color('detail', '#8a6a34')),
    ];
  }),
  cover('cover-corner', 'Off The Page', (page) => {
    const { w, h, m } = page;
    const x = 0.2 * w;
    const y = 0.33 * h;
    const sideLength = 0.5 * h;
    const sideHeight = 0.07 * m;
    const sideX = 0.11 * w;
    const sideY = h - 0.08 * m - sideLength / 2;
    return [
      paper(page, CREAM),
      photo([x, y, w - x, h - y]),
      title(page, [0.08 * w, 0.06 * h, 0.84 * w, 0.23 * h], PLAYFAIR, 0.12, INK, {
        horizontalAlign: 'left', verticalAlign: 'bottom', isBold: true,
      }),
      // Reads upwards along the photo.
      subtitle(page, [sideX - sideLength / 2, sideY - sideHeight / 2, sideLength, sideHeight], INTER, 0.024, INK, {
        horizontalAlign: 'left', rotation: -90,
      }),
    ];
  }),
  cover('cover-linen', 'Linen Book', (page) => {
    const { w, h, m, isWide } = page;
    const width = isWide ? 0.52 * w : 0.62 * w;
    const height = isWide ? 0.56 * h : 0.52 * h;
    return [
      paper(page, SAGE),
      photo([(w - width) / 2, 0.12 * h, width, height], { border: { widthPt: 7, color: PRINT_BORDER }, shadowPreset: 'soft' }),
      title(page, [0.1 * w, 0.7 * h, 0.8 * w, 0.14 * h], LORA, 0.075, ON_BOLD),
      rule((w - 0.1 * m) / 2, 0.855 * h, 0.1 * m, ON_BOLD),
      subtitle(page, [0.15 * w, 0.87 * h, 0.7 * w, 0.05 * h], LORA, 0.026, ON_BOLD, { isItalic: true }),
    ];
  }),
  cover('cover-color-panel', 'Color Panel', (page) => {
    const { w, h, m, isWide } = page;
    if (isWide) {
      const width = 0.38 * w;
      return [
        block([0, 0, width, h], TERRACOTTA),
        photo([width, 0, w - width, h]),
        title(page, [0.04 * w, 0.26 * h, width - 0.08 * w, 0.44 * h], PLAYFAIR, 0.1, ON_BOLD, { horizontalAlign: 'left', verticalAlign: 'bottom' }),
        block([0.04 * w, 0.73 * h, 0.1 * m, 0.03], ON_BOLD),
        subtitle(page, [0.04 * w, 0.76 * h, width - 0.08 * w, 0.08 * h], INTER, 0.026, ON_BOLD, { horizontalAlign: 'left' }),
      ];
    }
    const top = 0.66 * h;
    return [
      block([0, top, w, h - top], TERRACOTTA),
      photo([0, 0, w, top]),
      title(page, [0.08 * w, top + 0.035 * h, 0.84 * w, 0.185 * h], PLAYFAIR, 0.095, ON_BOLD, { horizontalAlign: 'left', verticalAlign: 'bottom' }),
      block([0.08 * w, top + 0.235 * h, 0.1 * m, 0.03], ON_BOLD),
      subtitle(page, [0.08 * w, top + 0.25 * h, 0.84 * w, 0.05 * h], INTER, 0.026, ON_BOLD, { horizontalAlign: 'left' }),
    ];
  }),
  cover('cover-moon', 'Full Moon', (page) => {
    const { w, h, m } = page;
    const size = 0.58 * m;
    const x = (w - size) / 2;
    const y = 0.09 * h;
    const gap = 0.022 * m;
    const star = (left: number, top: number, starSize: number) => (
      shape('ellipse', [left * w, top * h, starSize * m, starSize * m], color('panelDetail', '#e9d9ae'))
    );
    return [
      paper(page, NAVY),
      star(0.11, 0.14, 0.012), star(0.17, 0.52, 0.008), star(0.86, 0.12, 0.008), star(0.9, 0.36, 0.013), star(0.08, 0.36, 0.007), star(0.84, 0.6, 0.007),
      shape('ellipse', [x - gap, y - gap, size + gap * 2, size + gap * 2], null, { border: { widthPt: 1, color: color('panelDetail', '#e9d9ae') } }),
      photo([x, y, size, size], { frameShape: 'oval' }),
      title(page, [0.08 * w, 0.705 * h, 0.84 * w, 0.165 * h], SCRIPT, 0.115, ON_BOLD),
      subtitle(page, [0.15 * w, 0.88 * h, 0.7 * w, 0.05 * h], INTER, 0.023, color('panelDetail', '#e9d9ae')),
    ];
  }),
  cover('cover-bookplate', 'Bookplate', (page) => {
    const { w, h, m } = page;
    const width = Math.min(0.66 * w, 0.8 * h);
    const height = 0.32 * m;
    const x = (w - width) / 2;
    const y = (h - height) / 2;
    const inset = 0.016 * m;
    return [
      photo([0, 0, w, h]),
      block([x, y, width, height], CREAM, { shadowPreset: 'lifted' }),
      block([x + inset, y + inset, width - inset * 2, height - inset * 2], null, { border: { widthPt: 1, color: GOLD } }),
      title(page, [x + inset * 2.5, y + height * 0.12, width - inset * 5, height * 0.5], PLAYFAIR, 0.064, INK),
      rule((w - 0.08 * m) / 2, y + height * 0.665, 0.08 * m, GOLD),
      subtitle(page, [x + inset * 2.5, y + height * 0.7, width - inset * 5, height * 0.18], INTER, 0.021, BROWN),
    ];
  }),
  cover('cover-masthead', 'Magazine', (page) => {
    const { w, h, m } = page;
    const edge = 0.05 * m;
    const photoTop = 0.23 * h;
    const photoBottom = 0.9 * h;
    return [
      paper(page, color('paper', WHITE)),
      title(page, [edge, 0.035 * h, w - edge * 2, 0.175 * h], PLAYFAIR, 0.145, INK, { isBold: true }),
      photo([edge, photoTop, w - edge * 2, photoBottom - photoTop]),
      block([edge, photoTop - 0.05, w - edge * 2, 0.03], INK),
      subtitle(page, [edge, 0.915 * h, w - edge * 2, 0.05 * h], INTER, 0.024, INK, { horizontalAlign: 'left' }),
    ];
  }),
  cover('cover-instant-photo', 'Instant Photo', (page) => {
    const { w, h, m } = page;
    const height = Math.min(0.76 * h, 0.88 * w);
    const width = height * 0.84;
    const x = (w - width) / 2;
    const y = 0.09 * h;
    const edge = 0.055 * width;
    const tapeWidth = 0.2 * m;
    const tapeHeight = 0.05 * m;
    const picture = width - edge * 2;
    const [card, print, name] = tilt<DesignLayer>(-3.5, [
      block([x, y, width, height], WHITE, { shadowPreset: 'lifted' }),
      photo([x + edge, y + edge, picture, picture]),
      title(page, [x + edge, y + edge + picture, picture, height - picture - edge * 1.4], CAVEAT, 0.095, INK),
    ]);
    return [
      paper(page, KRAFT),
      card,
      print,
      name,
      block([(w - tapeWidth) / 2 - 0.02 * w, y - tapeHeight * 0.35, tapeWidth, tapeHeight], '#f3e6bdd9', { rotation: -6 }),
      subtitle(page, [0.15 * w, 0.895 * h, 0.7 * w, 0.06 * h], CAVEAT, 0.042, ON_KRAFT),
    ];
  }),
  cover('cover-cinema', 'Cinema', (page) => {
    const { w, h, m } = page;
    const top = 0.33 * h;
    const height = 0.42 * h;
    return [
      paper(page, BLACK),
      photo([0, top, w, height]),
      block([0, top - 0.09, w, 0.025], color('panelDetail', '#b89455')),
      block([0, top + height + 0.065, w, 0.025], color('panelDetail', '#b89455')),
      title(page, [0.08 * w, 0.07 * h, 0.84 * w, 0.21 * h], PLAYFAIR, 0.095, ON_BOLD, { isItalic: true }),
      subtitle(page, [0.1 * w, 0.8 * h, 0.8 * w, 0.1 * m], INTER, 0.026, color('panelDetail', '#d9bd84')),
    ];
  }),
  cover('cover-blocks', 'Color Blocks', (page) => {
    const { w, h } = page;
    return [
      paper(page, BLUSH),
      block([0.38 * w, 0.07 * h, 0.55 * w, 0.5 * h], MUSTARD_ACCENT),
      shape('ellipse', [0.05 * w, 0.5 * h, 0.24 * w, 0.24 * w], TERRACOTTA_ACCENT),
      photo([0.12 * w, 0.14 * h, 0.7 * w, 0.52 * h], { shadowPreset: 'soft' }),
      title(page, [0.36 * w, 0.69 * h, 0.57 * w, 0.17 * h], PLAYFAIR, 0.075, INK, { horizontalAlign: 'right', isBold: true }),
      subtitle(page, [0.36 * w, 0.865 * h, 0.57 * w, 0.05 * h], INTER, 0.024, INK, { horizontalAlign: 'right' }),
    ];
  }),
  cover('cover-ribbon', 'Ribbon', (page) => {
    const { w, h, m } = page;
    const y = 0.62 * h;
    const height = 0.24 * h;
    const inset = 0.014 * m;
    return [
      photo([0, 0, w, h]),
      block([0, y, w, height], CREAM),
      block([0, y + inset, w, 0.014], GOLD),
      block([0, y + height - inset, w, 0.014], GOLD),
      title(page, [0.08 * w, y + height * 0.13, 0.84 * w, height * 0.52], SCRIPT, 0.095, INK),
      subtitle(page, [0.1 * w, y + height * 0.68, 0.8 * w, height * 0.18], INTER, 0.022, BROWN),
    ];
  }),
];

const onePhoto: DesignedTemplate[] = [
  ...pair('art-arch', 'Arch', (page, hasCaption) => {
    const { w, h } = page;
    const height = (hasCaption ? 0.76 : 0.84) * h;
    const width = Math.min(0.76 * w, height * 0.85);
    return [
      paper(page, BLUSH),
      photo([(w - width) / 2, 0.08 * h, width, height], { frameShape: 'arch' }),
      ...(hasCaption ? [caption(page, [0.12 * w, 0.865 * h, 0.76 * w, 0.075 * h], LORA, 0.026, color('detail', '#6b4436'), { isItalic: true })] : []),
    ];
  }),
  ...pair('art-color-echo', 'Color Shadow', (page, hasCaption) => {
    const { w, h, m } = page;
    const shift = 0.045 * m;
    const edge = 0.1 * m;
    const width = w - edge * 2 - shift;
    const height = hasCaption ? 0.84 * h - edge - shift : h - edge * 2 - shift;
    return [
      block([edge + shift, edge + shift, width, height], SAGE_ACCENT),
      photo([edge, edge, width, height]),
      ...(hasCaption ? [caption(page, [edge, 0.865 * h, w - edge * 2, 0.06 * h], LORA, 0.024, INK, { horizontalAlign: 'right', isItalic: true })] : []),
    ];
  }),
  ...pair('art-taped', 'Taped Print', (page, hasCaption) => {
    const { w, h, m } = page;
    const width = 0.72 * w;
    const height = (hasCaption ? 0.64 : 0.76) * h;
    const x = (w - width) / 2;
    const y = hasCaption ? 0.1 * h : (h - height) / 2;
    const tape: [number, number] = [0.17 * m, 0.045 * m];
    return [
      paper(page, CREAM),
      ...tilt<DesignLayer>(2.5, [
        photo([x, y, width, height], { border: { widthPt: 10, color: WHITE }, shadowPreset: 'soft' }),
        block([x - tape[0] * 0.42, y - tape[1] * 0.1, ...tape], '#e3c98ecc', { rotation: -42 }),
        block([x + width - tape[0] * 0.58, y + height - tape[1] * 0.9, ...tape], '#e3c98ecc', { rotation: -42 }),
      ]),
      ...(hasCaption ? [caption(page, [0.12 * w, 0.83 * h, 0.76 * w, 0.1 * h], CAVEAT, 0.05, INK)] : []),
    ];
  }),
  ...pair('art-round', 'Porthole', (page, hasCaption) => {
    const { w, h, m } = page;
    const size = (hasCaption ? 0.74 : 0.8) * m;
    const y = ((hasCaption ? 0.86 : 1) * h - size) / 2;
    return [
      photo([(w - size) / 2, y, size, size], { frameShape: 'oval' }),
      ...(hasCaption ? [
        rule((w - 0.08 * m) / 2, 0.865 * h, 0.08 * m, GOLD),
        caption(page, [0.12 * w, 0.88 * h, 0.76 * w, 0.065 * h], LORA, 0.024, INK),
      ] : []),
    ];
  }),
  inside('art-quote', 'Photo And Quote', (page) => {
    const { w, h, m } = page;
    return [
      paper(page, CREAM),
      photo([0, 0, w, 0.62 * h]),
      block([(w - 0.1 * m) / 2, 0.675 * h, 0.1 * m, 0.03], TERRACOTTA_ACCENT),
      text('caption', 'A line you want to remember', page, [0.12 * w, 0.705 * h, 0.76 * w, 0.22 * h], LORA, 0.046, INK, { isItalic: true }),
    ];
  }),
  ...pair('art-gallery-wall', 'Gallery Wall', (page, hasCaption) => {
    const { w, h, m } = page;
    const width = (hasCaption ? 0.62 : 0.7) * w;
    const height = (hasCaption ? 0.6 : 0.7) * h;
    const x = (w - width) / 2;
    const y = hasCaption ? 0.11 * h : (h - height) / 2;
    const mat = 0.055 * m;
    return [
      paper(page, color('tint', '#e7e4dd')),
      block([x, y, width, height], WHITE, { border: { widthPt: 5, color: WALL_FRAME }, shadowPreset: 'dramatic' }),
      photo([x + mat, y + mat, width - mat * 2, height - mat * 2]),
      ...(hasCaption ? [
        block([(w - 0.36 * m) / 2, 0.81 * h, 0.36 * m, 0.09 * m], WHITE, { shadowPreset: 'soft' }),
        caption(page, [(w - 0.33 * m) / 2, 0.81 * h + 0.008 * m, 0.33 * m, 0.074 * m], INTER, 0.017, INK),
      ] : []),
    ];
  }),
  inside('art-tall-margin', 'Side Note', (page) => {
    const { w, h, m } = page;
    const x = 0.24 * w;
    const length = 0.7 * h;
    const height = 0.09 * m;
    return [
      photo([x, 0, w - x, h]),
      block([x - 0.025 * m, 0, 0.025 * m, h], MUSTARD_ACCENT),
      caption(page, [0.11 * w - length / 2, h - 0.08 * m - length / 2 - height / 2, length, height], PLAYFAIR, 0.036, INK, {
        horizontalAlign: 'left', isItalic: true, rotation: -90,
      }),
    ];
  }),
];

const severalPhotos: DesignedTemplate[] = [
  ...pair('art-two-prints', 'Two Prints', (page, hasCaption) => {
    const { w, h } = page;
    const width = 0.56 * w;
    const height = (hasCaption ? 0.4 : 0.44) * h;
    const border = { widthPt: 8, color: WHITE };
    return [
      paper(page, color('tint', '#dfe6da')),
      photo([0.09 * w, 0.07 * h, width, height], { border, shadowPreset: 'soft', rotation: -4 }),
      photo([0.35 * w, (hasCaption ? 0.43 : 0.49) * h, width, height], { border, shadowPreset: 'lifted', rotation: 3 }),
      ...(hasCaption ? [caption(page, [0.06 * w, 0.875 * h, 0.88 * w, 0.075 * h], CAVEAT, 0.046, INK)] : []),
    ];
  }),
  ...pair('art-two-arches', 'Twin Arches', (page, hasCaption) => {
    const { w, h } = page;
    const width = 0.38 * w;
    const height = (hasCaption ? 0.64 : 0.74) * h;
    const top = 0.08 * h;
    const frame = { frameShape: 'arch' } as const;
    return [
      paper(page, CREAM),
      photo([0.1 * w, top, width, height], frame),
      photo([0.52 * w, hasCaption ? 0.17 * h : h - top - height, width, height], frame),
      ...(hasCaption ? [caption(page, [0.1 * w, 0.86 * h, 0.8 * w, 0.07 * h], LORA, 0.026, INK, { isItalic: true })] : []),
    ];
  }),
  inside('art-three-insets', 'Photo With Insets', (page) => {
    const { w, h, m } = page;
    const size = 0.27 * m;
    const edge = 0.055 * m;
    const inset = { border: { widthPt: 5, color: WHITE }, shadowPreset: 'lifted' };
    return [
      photo([0, 0, w, h]),
      photo([w - edge * 1.6 - size * 2, h - edge - size, size, size], inset),
      photo([w - edge - size, h - edge - size, size, size], inset),
    ];
  }),
  ...pair('art-three-prints', 'Scattered Prints', (page, hasCaption) => {
    const { w, h } = page;
    const border = { widthPt: 8, color: WHITE };
    const [second, third, lastHeight] = hasCaption ? [0.28, 0.52, 0.34] : [0.32, 0.57, 0.36];
    return [
      paper(page, KRAFT),
      photo([0.08 * w, 0.07 * h, 0.5 * w, 0.36 * h], { border, shadowPreset: 'soft', rotation: -5 }),
      photo([0.44 * w, second * h, 0.48 * w, 0.36 * h], { border, shadowPreset: 'lifted', rotation: 4 }),
      photo([0.1 * w, third * h, 0.5 * w, lastHeight * h], { border, shadowPreset: 'lifted', rotation: -2 }),
      ...(hasCaption ? [caption(page, [0.4 * w, 0.88 * h, 0.52 * w, 0.075 * h], CAVEAT, 0.046, ON_KRAFT, { horizontalAlign: 'right' })] : []),
    ];
  }),
  ...pair('art-three-bubbles', 'Bubbles', (page, hasCaption) => {
    const { w, h, m } = page;
    const small = (hasCaption ? 0.27 : 0.31) * m;
    return [
      paper(page, BLUSH),
      shape('ellipse', [0.72 * w, 0.06 * h, 0.12 * m, 0.12 * m], MUSTARD_ACCENT),
      shape('ellipse', [0.07 * w, 0.62 * h, 0.07 * m, 0.07 * m], TERRACOTTA_ACCENT),
      photo([0.06 * w, 0.06 * h, 0.56 * m, 0.56 * m], { frameShape: 'oval' }),
      photo([w - 0.44 * m, h * (hasCaption ? 0.58 : 0.62) - 0.19 * m, 0.38 * m, 0.38 * m], { frameShape: 'oval' }),
      photo([0.18 * w, hasCaption ? 0.66 * h : 0.94 * h - small, small, small], { frameShape: 'oval' }),
      ...(hasCaption ? [
        caption(page, [0.5 * w, 0.85 * h, 0.44 * w, 0.08 * h], LORA, 0.026, color('detail', '#6b4436'), { isItalic: true, horizontalAlign: 'right' }),
      ] : []),
    ];
  }),
  inside('art-four-booth', 'Photo Booth', (page) => {
    const { w, h, m } = page;
    const edge = 0.02 * m;
    const stripHeight = 0.88 * h;
    const frameHeight = (stripHeight - edge * 5) / 4;
    const frameWidth = Math.min(frameHeight * 1.3, 0.46 * w);
    const x = 0.09 * w;
    const y = 0.06 * h;
    const noteX = x + frameWidth + edge * 2 + 0.05 * w;
    return [
      paper(page, MUSTARD),
      block([x, y, frameWidth + edge * 2, stripHeight], BOOTH_STRIP, { shadowPreset: 'lifted' }),
      ...[0, 1, 2, 3].map((index) => photo([x + edge, y + edge + index * (frameHeight + edge), frameWidth, frameHeight])),
      caption(page, [noteX, 0.3 * h, w * 0.94 - noteX, 0.4 * h], CAVEAT, 0.085, ON_MUSTARD, { horizontalAlign: 'left' }),
    ];
  }),
  inside('art-four-rounded', 'Soft Corners', (page) => {
    const { w, h, m } = page;
    const edge = 0.07 * m;
    const gap = 0.025 * m;
    const width = w - edge * 2 - gap;
    const height = (h - edge * 2 - gap) / 2;
    const lower = edge + height + gap;
    const frame = { frameShape: 'rounded' } as const;
    return [
      paper(page, color('tint', '#e3e8df')),
      photo([edge, edge, width * 0.58, height], frame),
      photo([edge + width * 0.58 + gap, edge, width * 0.42, height], frame),
      photo([edge, lower, width * 0.42, height], frame),
      photo([edge + width * 0.42 + gap, lower, width * 0.58, height], frame),
    ];
  }),
];

export const designedTemplates: DesignedTemplate[] = [...covers, ...onePhoto, ...severalPhotos];
