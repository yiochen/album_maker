import type {
  AlbumSettings,
  ImageContent,
  ImagePageElement,
  NormalizedRect,
  PageElement,
  PoolImage,
  TemplateContent,
  TemplateDefinition,
  TemplateLeafNode,
  TemplateNode,
  TemplateTextStyle,
  PhysicalUnit,
  Alignment,
} from '../types';
import { isImageElement, isTextElement } from '../types';
import { getTakenOn } from '../utils/photoDate';
import { resolveFontFamily } from '../utils/fonts';

interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LayoutLeaf {
  node: TemplateLeafNode;
  rect: LayoutRect;
}

export type PageSide = 'left' | 'right';

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function toInches(unit: PhysicalUnit): number {
  return unit.unit === 'mm' ? unit.value / 25.4 : unit.value;
}

export function albumLengthToInches(value: number, unit: AlbumSettings['unit']): number {
  return unit === 'cm' ? value / 2.54 : value;
}

function toPt(style?: TemplateTextStyle): number {
  if (!style?.fontSize) return 12;
  return toInches(style.fontSize) * 72;
}

const EDGE_TOLERANCE = 1e-6;

/** Whether an element lies fully on one page. Elements across the fold are on neither. */
export function isElementOnSide(node: PageElement, side: PageSide): boolean {
  const [start, end] = side === 'left' ? [0, 0.5] : [0.5, 1];
  // Summed frame widths can miss the page edge by a rounding error.
  return node.box.x1 >= start - EDGE_TOLERANCE && node.box.x2 <= end + EDGE_TOLERANCE;
}

function insetRect(rect: LayoutRect, node: TemplateNode): LayoutRect {
  const top = node.padding?.top ? toInches(node.padding.top) : 0;
  const right = node.padding?.right ? toInches(node.padding.right) : 0;
  const bottom = node.padding?.bottom ? toInches(node.padding.bottom) : 0;
  const left = node.padding?.left ? toInches(node.padding.left) : 0;

  const width = Math.max(0, rect.width - left - right);
  const height = Math.max(0, rect.height - top - bottom);
  return {
    x: rect.x + left,
    y: rect.y + top,
    width,
    height,
  };
}

function collectLeafLayouts(node: TemplateNode, rect: LayoutRect, out: LayoutLeaf[]): void {
  const innerRect = insetRect(rect, node);
  if (node.nodeType === 'leaf') {
    out.push({ node, rect: innerRect });
    return;
  }

  const children = node.children;
  if (children.length === 0) return;

  const gap = node.gap ? toInches(node.gap) : 0;
  const mainSize = node.direction === 'row' ? innerRect.width : innerRect.height;
  const crossSize = node.direction === 'row' ? innerRect.height : innerRect.width;
  const totalGap = gap * Math.max(0, children.length - 1);
  const availableMain = Math.max(0, mainSize - totalGap);

  let fixedMainSum = 0;
  for (const child of children) {
    const fixedMain =
      node.direction === 'row'
        ? child.fixedWidth ? toInches(child.fixedWidth) : undefined
        : child.fixedHeight ? toInches(child.fixedHeight) : undefined;
    if (fixedMain !== undefined) fixedMainSum += fixedMain;
  }

  const remainingMain = Math.max(0, availableMain - fixedMainSum);
  let flexSum = 0;
  for (const child of children) {
    const fixedMain =
      node.direction === 'row'
        ? child.fixedWidth ? toInches(child.fixedWidth) : undefined
        : child.fixedHeight ? toInches(child.fixedHeight) : undefined;
    if (fixedMain === undefined) flexSum += child.flexGrow ?? 1;
  }
  const safeFlexSum = flexSum > 0 ? flexSum : 1;

  let cursor = 0;
  for (const child of children) {
    const fixedMain =
      node.direction === 'row'
        ? child.fixedWidth ? toInches(child.fixedWidth) : undefined
        : child.fixedHeight ? toInches(child.fixedHeight) : undefined;
    const main = fixedMain ?? (remainingMain * ((child.flexGrow ?? 1) / safeFlexSum));

    const fixedCross =
      node.direction === 'row'
        ? child.fixedHeight ? toInches(child.fixedHeight) : undefined
        : child.fixedWidth ? toInches(child.fixedWidth) : undefined;
    const cross = Math.min(crossSize, fixedCross ?? crossSize);

    const childRect: LayoutRect = node.direction === 'row'
      ? {
        x: innerRect.x + cursor,
        y: innerRect.y,
        width: Math.max(0, main),
        height: Math.max(0, cross),
      }
      : {
        x: innerRect.x,
        y: innerRect.y + cursor,
        width: Math.max(0, cross),
        height: Math.max(0, main),
      };

    collectLeafLayouts(child, childRect, out);
    cursor += Math.max(0, main) + gap;
  }
}

function fitRectToAspectRatio(rect: LayoutRect, aspectRatio: number, alignment: Alignment): LayoutRect {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0 || rect.width <= 0 || rect.height <= 0) {
    return rect;
  }

  const rectAspectRatio = rect.width / rect.height;
  let width = rect.width;
  let height = rect.height;

  if (rectAspectRatio > aspectRatio) {
    width = rect.height * aspectRatio;
  } else {
    height = rect.width / aspectRatio;
  }

  const extraX = rect.width - width;
  const extraY = rect.height - height;
  const horizontalBias = alignment === 'left' ? 0 : alignment === 'right' ? 1 : 0.5;
  const verticalBias = alignment === 'top' ? 0 : alignment === 'bottom' ? 1 : 0.5;

  return {
    x: rect.x + (extraX * clamp(horizontalBias, 0, 1)),
    y: rect.y + (extraY * clamp(verticalBias, 0, 1)),
    width,
    height,
  };
}

function templateContentToElement(
  content: TemplateContent | null,
  leafRect: LayoutRect,
  pageWidthInches: number,
  pageHeightInches: number,
  side: PageSide,
  boundImage?: PoolImage
): PageElement | null {
  if (content === null || content.type === 'image') {
    const aspectRatio = boundImage
      ? (boundImage.width && boundImage.height ? boundImage.width / boundImage.height : 1)
      : (content?.aspectRatio ?? null);
    const fittedRect = aspectRatio === null
      ? leafRect
      : fitRectToAspectRatio(leafRect, aspectRatio, content?.boxAlignment ?? 'center');
    const x1Page = fittedRect.x / pageWidthInches;
    const y1 = fittedRect.y / pageHeightInches;
    const x2Page = (fittedRect.x + fittedRect.width) / pageWidthInches;
    const y2 = (fittedRect.y + fittedRect.height) / pageHeightInches;
    const xOffset = side === 'left' ? 0 : 0.5;
    const x1 = xOffset + (x1Page * 0.5);
    const x2 = xOffset + (x2Page * 0.5);
    return {
      id: crypto.randomUUID(),
      type: 'image',
      content: {
        assetId: boundImage?.assetId ?? null,
        originalWidth: boundImage?.width,
        originalHeight: boundImage?.height,
        takenOn: boundImage && getTakenOn(boundImage),
        sourceId: boundImage?.sourceId ?? 'placeholder',
        sourceImageId: boundImage?.sourceImageId ?? `placeholder-${Date.now()}-${crypto.randomUUID()}`,
        video: boundImage?.video,
        contentTransform: {
          zoom: 1,
          panX: 0.5,
          panY: 0.5,
        },
        originalAspectRatio: aspectRatio ?? 1,
        lockAspectRatio: boundImage ? true : aspectRatio !== null,
        isPlaceholder: !boundImage,
      },
      box: { x1, y1, x2, y2 },
    };
  }

  const x1Page = leafRect.x / pageWidthInches;
  const y1 = leafRect.y / pageHeightInches;
  const x2Page = (leafRect.x + leafRect.width) / pageWidthInches;
  const y2 = (leafRect.y + leafRect.height) / pageHeightInches;
  const xOffset = side === 'left' ? 0 : 0.5;
  const x1 = xOffset + (x1Page * 0.5);
  const x2 = xOffset + (x2Page * 0.5);

  return {
    id: crypto.randomUUID(),
    type: 'text',
    content: {
      runs: [{ text: '' }],
      defaultStyle: {
        fontFamily: resolveFontFamily(content.style?.fontFamily).cssValue,
        fontSize: toPt(content.style),
        fontWeight: content.style?.fontWeight ?? 'normal',
        fontStyle: content.style?.fontStyle ?? 'normal',
        fill: content.style?.color ?? '#000000',
        underline: content.style?.underline ?? false,
      },
      placeholderText: content.text ?? 'Text',
      placeholderVerticalAlign: content.verticalAlign,
      textAlign: content.horizontalAlign,
      lineHeight: 1.2,
    },
    box: { x1, y1, x2, y2 },
  };
}

function countImageElements(node: TemplateNode): number {
  if (node.nodeType === 'leaf') {
    return node.content === null || node.content.type === 'image' ? 1 : 0;
  }
  return node.children.reduce((sum, child) => sum + countImageElements(child), 0);
}

export function countTemplateImageElements(template: TemplateDefinition): number {
  return countImageElements(template.root);
}

export function isTemplateAspectRatioValid(template: TemplateDefinition, pageAspectRatio: number): boolean {
  if (template.validAspectRatio.min !== undefined && pageAspectRatio < template.validAspectRatio.min) return false;
  if (template.validAspectRatio.max !== undefined && pageAspectRatio > template.validAspectRatio.max) return false;
  return true;
}

interface TemplateLeafLayout {
  leaves: LayoutLeaf[];
  pageWidthInches: number;
  pageHeightInches: number;
}

function layoutTemplateLeaves(template: TemplateDefinition, settings: AlbumSettings): TemplateLeafLayout {
  const pageWidthInches = albumLengthToInches(settings.pageWidth, settings.unit);
  const pageHeightInches = albumLengthToInches(settings.pageHeight, settings.unit);
  const margin = toInches(template.pageContext.defaultMargin);

  const rootRect: LayoutRect = {
    x: margin,
    y: margin,
    width: Math.max(0, pageWidthInches - margin * 2),
    height: Math.max(0, pageHeightInches - margin * 2),
  };

  const leafLayouts: LayoutLeaf[] = [];
  collectLeafLayouts(template.root, rootRect, leafLayouts);

  return { leaves: leafLayouts, pageWidthInches, pageHeightInches };
}

export function applyTemplateToSpreadSide(
  spreadElements: PageElement[],
  template: TemplateDefinition,
  settings: AlbumSettings,
  side: PageSide
): PageElement[] {
  const { leaves: leafLayouts, pageWidthInches, pageHeightInches } = layoutTemplateLeaves(template, settings);

  const generated = leafLayouts
    .map(({ node, rect }) => templateContentToElement(node.content, rect, pageWidthInches, pageHeightInches, side))
    .filter((el): el is PageElement => el !== null);

  const retained = spreadElements.filter(el => !isElementOnSide(el, side));
  return [...retained, ...generated];
}

export function applyTemplateToSpreadSideWithImages(
  spreadElements: PageElement[],
  template: TemplateDefinition,
  settings: AlbumSettings,
  side: PageSide,
  selectedImages: PoolImage[]
): PageElement[] {
  const { leaves: leafLayouts, pageWidthInches, pageHeightInches } = layoutTemplateLeaves(template, settings);

  let imageIndex = 0;
  const generated = leafLayouts
    .map(({ node, rect }) => {
      const boundImage = node.content === null || node.content.type === 'image'
        ? selectedImages[imageIndex++]
        : undefined;

      return templateContentToElement(node.content, rect, pageWidthInches, pageHeightInches, side, boundImage);
    })
    .filter((el): el is PageElement => el !== null);

  const retained = spreadElements.filter(el => !isElementOnSide(el, side));
  return [...retained, ...generated];
}

/** A photo to put in a page's frames: one from the pool, or one that is already on the page. */
export type LayoutPhoto = PoolImage | ImagePageElement;

const isPlacedPhoto = (photo: LayoutPhoto): photo is ImagePageElement => 'content' in photo;

/** Photos on one page, in the order that layouts fill their frames. */
export function getPhotosOnSide(elements: PageElement[], side: PageSide): ImagePageElement[] {
  return elements.filter((el): el is ImagePageElement => (
    isImageElement(el) && !el.content.isPlaceholder && isElementOnSide(el, side)
  ));
}

const hasText = (element: PageElement): boolean =>
  isTextElement(element) && element.content.runs.some((run) => run.text.trim().length > 0);

/** Moves text over a slot without resizing it: its lines are already broken for its own width. */
function centerInSlot(text: PageElement, slot: NormalizedRect, side: PageSide): PageElement {
  const width = text.box.x2 - text.box.x1;
  const height = text.box.y2 - text.box.y1;
  const pageStart = side === 'left' ? 0 : 0.5;
  const x1 = clamp((slot.x1 + slot.x2 - width) / 2, pageStart, Math.max(pageStart, pageStart + 0.5 - width));
  const y1 = clamp((slot.y1 + slot.y2 - height) / 2, 0, Math.max(0, 1 - height));
  return { ...text, box: { x1, y1, x2: x1 + width, y2: y1 + height } };
}

function withPhoto(frame: ImagePageElement, photo: LayoutPhoto): ImagePageElement {
  if (!isPlacedPhoto(photo)) return { ...frame, content: { ...createImageContent(photo), lockAspectRatio: false } };
  // The crop was made for the old frame's shape, so only rotation and flips carry over.
  const contentTransform: ImageContent['contentTransform'] = {
    zoom: 1,
    panX: 0.5,
    panY: 0.5,
    ...(photo.content.contentTransform?.orientation && { orientation: photo.content.contentTransform.orientation }),
  };
  return {
    ...photo,
    rotation: 0,
    box: frame.box,
    content: { ...photo.content, contentTransform, lockAspectRatio: false },
  };
}

/**
 * Lays out one page with a template, placing `photos` in order. Unlike
 * `applyTemplateToSpreadSideWithImages`, photos are cropped to fill their frames, so neighbouring
 * frames keep the even gaps of the template.
 *
 * Frames left over stay empty. Photos left over are dropped, and reported by `droppedCount`.
 * Text the user wrote and shapes stay on the page.
 */
export function layoutPageWithPhotos(
  spreadElements: PageElement[],
  template: TemplateDefinition,
  settings: AlbumSettings,
  side: PageSide,
  photos: LayoutPhoto[],
): { elements: PageElement[]; droppedCount: number } {
  const { leaves, pageWidthInches, pageHeightInches } = layoutTemplateLeaves(template, settings);
  const frameCount = countTemplateImageElements(template);
  const writtenTexts = spreadElements.filter((el) => isElementOnSide(el, side) && hasText(el));

  let photoIndex = 0;
  let textIndex = 0;
  const generated: PageElement[] = [];
  for (const { node, rect } of leaves) {
    const isText = node.content?.type === 'text';
    // A single photo has no neighbours to line up with, so it keeps the shape the template asks for.
    const content = !isText && frameCount > 1 && node.content?.type === 'image'
      ? { ...node.content, aspectRatio: null }
      : node.content;
    const photo = isText ? undefined : photos[photoIndex++];
    const frame = templateContentToElement(content, rect, pageWidthInches, pageHeightInches, side);
    if (!frame) continue;

    if (isImageElement(frame)) {
      generated.push(photo ? withPhoto(frame, photo) : frame);
      continue;
    }

    const written = writtenTexts[textIndex++];
    generated.push(written ? centerInSlot(written, frame.box, side) : frame);
  }

  const placedTextIds = new Set(writtenTexts.slice(0, textIndex).map((el) => el.id));
  const kept = spreadElements.filter((el) => (
    isElementOnSide(el, side) && (el.type === 'shape' || (hasText(el) && !placedTextIds.has(el.id)))
  ));
  return {
    elements: [...spreadElements.filter((el) => !isElementOnSide(el, side)), ...generated, ...kept],
    droppedCount: Math.max(0, photos.length - photoIndex),
  };
}

/** Uncropped content for a photo from the pool. */
export function createImageContent(image: PoolImage): ImageContent {
  return {
    assetId: image.assetId,
    border: { widthPt: 0, color: '#ffffff' },
    originalWidth: image.width,
    originalHeight: image.height,
    takenOn: getTakenOn(image),
    sourceId: image.sourceId,
    sourceImageId: image.sourceImageId,
    video: image.video,
    contentTransform: { zoom: 1, panX: 0.5, panY: 0.5 },
    originalAspectRatio: (image.width || 1) / (image.height || 1),
    lockAspectRatio: true,
    isPlaceholder: false,
  };
}

/** Puts photos, in order, into the empty frames of one page. Extra photos are ignored. */
export function fillEmptyFrames(elements: PageElement[], side: PageSide, photos: PoolImage[]): PageElement[] {
  let photoIndex = 0;
  return elements.map((el) => {
    if (!isImageElement(el) || !el.content.isPlaceholder || !isElementOnSide(el, side)) return el;
    const photo = photos[photoIndex++];
    if (!photo) return el;
    return {
      ...el,
      content: {
        ...createImageContent(photo),
        border: el.content.border ?? { widthPt: 0, color: '#ffffff' },
        lockAspectRatio: el.content.lockAspectRatio,
      },
    };
  });
}

/** Swaps left and right within one page. Contents are not mirrored. */
export function mirrorPageLayout(elements: PageElement[], side: PageSide): PageElement[] {
  const edgeSum = side === 'left' ? 0.5 : 1.5;
  return elements.map((el) => (
    isElementOnSide(el, side)
      ? { ...el, rotation: -(el.rotation ?? 0), box: { ...el.box, x1: edgeSum - el.box.x2, x2: edgeSum - el.box.x1 } }
      : el
  ));
}
