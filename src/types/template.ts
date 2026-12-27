import type { FrameShape, LayoutTextSlot, ShapeBorder, ThemeColor } from './index';

/**
 * Template DOM model for the print-layout engine.
 *
 * Core principles:
 * 1) Layout first, content second: branch nodes split space; leaf nodes render inside that box.
 * 2) Strict node separation: a node is either branch (structure) or leaf (content), never both.
 * 3) Print-safe units: fixed sizing, margins, paddings, and gaps use physical units.
 * 4) No circular sizing: aspect-ratio constraints live only on image content payloads.
 */
export type PhysicalUnitKind = 'in' | 'mm';

/** Physical measurement used for print-aware dimensions (inches or millimeters). */
export interface PhysicalUnit {
  value: number;
  unit: PhysicalUnitKind;
}

/** Optional per-side inset applied before child layout is computed. */
export interface PhysicalPadding {
  top?: PhysicalUnit;
  right?: PhysicalUnit;
  bottom?: PhysicalUnit;
  left?: PhysicalUnit;
}

export type Alignment = 'top' | 'bottom' | 'center' | 'left' | 'right';

export type HorizontalAlignment = Extract<Alignment, 'left' | 'center' | 'right'>;
export type VerticalAlignment = Extract<Alignment, 'top' | 'center' | 'bottom'>;

/** Leaf payload for image slots. */
export interface ImageTemplateContent {
  type: 'image';
  /** Optional image aspect ratio constraint. Null means stretch to fill the leaf box. */
  aspectRatio: number | null;
  /** Positioning anchor used when content letterboxes/crops inside the leaf box. */
  boxAlignment: Alignment;
}

/** Leaf payload for text. Text flows inside fixed layout bounds and does not drive parent size. */
export interface TextTemplateContent {
  type: 'text';
  horizontalAlign: HorizontalAlignment;
  verticalAlign: VerticalAlignment;
  text?: string;
  style?: TemplateTextStyle;
}

/** Basic text styling tokens for template-time defaults/placeholders. */
export interface TemplateTextStyle {
  fontFamily?: string;
  fontSize?: PhysicalUnit;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  color?: string;
  underline?: boolean;
}

export type TemplateContent = ImageTemplateContent | TextTemplateContent;

/** Shared sizing properties used by both branch and leaf nodes. */
export interface BaseTemplateNode {
  id: string;
  /** Relative share of remaining space among siblings in the parent axis. */
  flexGrow?: number;
  /** Fixed physical width override (main/cross-axis interpretation depends on parent direction). */
  fixedWidth?: PhysicalUnit;
  /** Fixed physical height override (main/cross-axis interpretation depends on parent direction). */
  fixedHeight?: PhysicalUnit;
  /** Optional fill color rendered for the node box before content. */
  backgroundColor?: string;
  /** Inset applied before computing child layout or placing leaf content. */
  padding?: PhysicalPadding;
}

/** Layout container node: owns structure only, never content. */
export interface TemplateBranchNode extends BaseTemplateNode {
  nodeType: 'branch';
  direction: 'row' | 'column';
  /** Physical spacing inserted between adjacent children. */
  gap?: PhysicalUnit;
  children: TemplateNode[];
  content?: never;
}

/** Content node: owns payload only, never children/layout direction. */
export interface TemplateLeafNode extends BaseTemplateNode {
  nodeType: 'leaf';
  /** Null means explicit empty placeholder cell. */
  content: TemplateContent | null;
  direction?: never;
  gap?: never;
  children?: never;
}

export type TemplateNode = TemplateBranchNode | TemplateLeafNode;

export interface TemplatePageContext {
  /** Outer page inset applied before root layout begins. */
  defaultMargin: PhysicalUnit;
}

/** Optional page-ratio compatibility filter for template selection. */
export interface AspectRatioRange {
  min?: number;
  max?: number;
}

/** A layout that splits the page into boxes. */
export interface BoxTemplate {
  id: string;
  name: string;
  pageContext: TemplatePageContext;
  validAspectRatio: AspectRatioRange;
  root: TemplateNode;
}

/** Position on the page in inches, before rotation. Must stay on the page. */
interface DesignLayerBase {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise, in degrees. */
  rotation?: number;
  shadowPreset?: string;
}

export interface PhotoLayer extends DesignLayerBase {
  type: 'photo';
  frameShape?: FrameShape;
  border?: ShapeBorder;
}

/** Fixed, or one that follows the album's theme. */
export type DesignColor = string | ThemeColor;

export interface ShapeLayer extends DesignLayerBase {
  type: 'shape';
  shape: 'rectangle' | 'ellipse' | 'arch';
  /** Null for an outline. Then the color of the border follows the theme. */
  fill: DesignColor | null;
  border?: { widthPt: number; color: DesignColor };
}

export interface TextLayer extends DesignLayerBase {
  type: 'text';
  slot: LayoutTextSlot;
  /** Prompt that is shown until something is written. */
  text: string;
  /** ID of a font in `src/utils/fonts.ts`. */
  font: string;
  sizePt: number;
  color: DesignColor;
  horizontalAlign: HorizontalAlignment;
  verticalAlign: VerticalAlignment;
  isBold?: boolean;
  isItalic?: boolean;
}

export type DesignLayer = PhotoLayer | ShapeLayer | TextLayer;

/** A layout of layers on top of each other, with its own colors and type. */
export interface DesignedTemplate {
  id: string;
  name: string;
  /** Covers have a title and a subtitle, and get their own place in the pickers. */
  isCover: boolean;
  validAspectRatio: AspectRatioRange;
  /** Layers from back to front for a page of this size in inches. Photos are filled in this order. */
  getLayers: (page: { width: number; height: number }) => DesignLayer[];
}

export type TemplateDefinition = BoxTemplate | DesignedTemplate;

export const isDesignedTemplate = (template: TemplateDefinition): template is DesignedTemplate => 'getLayers' in template;
