// Album settings
export type Unit = 'inch' | 'cm';

// Snap edge for runtime snapping calculations
export type SnapEdge =
  | 'left' | 'right' | 'top' | 'bottom'
  | 'seam'
  | 'left-center-h' | 'left-center-v'
  | 'right-center-h' | 'right-center-v';

export interface AlbumSettings {
  pageWidth: number;
  pageHeight: number;
  unit: Unit;
  isSquare: boolean;
  maxPages: number;
  /** Prints the day each photo was taken in its corner. */
  showPhotoDates?: boolean;
  /** ID of a theme in `src/utils/colorThemes.ts`. Without one, designed layouts have their own colors. */
  colorTheme?: string;
}



// Album and page related types
export interface Album {
  id: string;
  name: string;
  settings: AlbumSettings;
  createdAt: number;
  updatedAt: number;
  spreads: Spread[];
  imagePool: PoolImage[];
  /** Tags that the user made, in the order they are shown. */
  tags?: PhotoTag[];
}

/** Something to find photos of the image pool by. */
export interface PhotoTag {
  id: string;
  name: string;
}

// Album metadata (for list view, without full data)
export interface AlbumMetadata {
  id: string;
  name: string;
  lastModified: number;
  pageCount?: number;
  thumbnailUrl?: string;
}

export interface Spread {
  id: string; // ID of the spread (can be same as left page ID)
  versionId: string; // Unique ID for cache invalidation (UUID)
  elements: PageElement[];
  /** Background of both pages, or of the left one if `rightBackground` is set. */
  background?: string;
  /** Only set when the right page has another background, after pages were added or deleted. */
  rightBackground?: string;
  /**
   * IDs of the two pages, which they keep when they are paired with other pages. Without it, they
   * follow from the spread ID. Always read them with `getPageId`.
   */
  pageIds?: { left: string; right: string };
}

/**
 * Content data specific to image elements.
 * Contains all image-related fields: Asset ID, source identification,
 * inner positioning (SmartFrame), and aspect ratio settings.
 */
/** A video on the server, which other frames can be taken from. */
export interface VideoRef {
  /** `video-<hash>`. The server keeps the video as long as an album refers to it. */
  id: string;
  /** Frames per second, if known. */
  fps?: number;
}

export interface VideoFrame extends VideoRef {
  /** Where the chosen frame is, in seconds. Not set as long as it is the still from Google Photos. */
  time?: number;
}

export interface ImageContent {
  /** Asset ID of the image bytes, or null for a placeholder. URLs are derived with `assetUrl` and never stored. */
  assetId: string | null;
  border?: {
    widthPt: number;
    color: string;
  };
  /** Original source image width in pixels (full resolution). */
  originalWidth?: number;
  /** Original source image height in pixels (full resolution). */
  originalHeight?: number;
  /** The day the photo was taken as YYYY-MM-DD, if known. Kept even while the album does not show dates. */
  takenOn?: string;
  /** Editor-only frame placeholder state. Placeholder image elements are skipped during export rendering. */
  isPlaceholder?: boolean;
  /** Identifies which photo source/provider this image came from (e.g., "google-photos", "dummy-colors") */
  sourceId: string;
  /** The unique ID of this image within its source (e.g., Google Photos media item ID) */
  sourceImageId: string;
  /** Set if this is a frame of a video. Every image has its own, so one video can show several moments. */
  video?: VideoFrame;
  /**
   * Inner image positioning and orientation within the frame (SmartFrame).
   *
   * ## Rendering Pipeline (applied in this order):
   *   1. Source image pixels
   *   2. Apply `orientation` matrix (rotate/flip the source)
   *   3. Compute effective dimensions (width/height swap if 90°/270°)
   *   4. Compute "cover" fit to frame (background-size: cover)
   *   5. Apply `zoom` (scale multiplier on top of cover)
   *   6. Apply `panX`/`panY` (position offset within frame)
   *   7. Clip to frame box
   */
  contentTransform?: {
    /** Scale multiplier on top of the "cover" fit. 1.0 = exactly cover, >1 = zoom in. */
    zoom: number;
    /** Horizontal pan position (0.0 = left edge, 0.5 = centered, 1.0 = right edge). View-relative. */
    panX: number;
    /** Vertical pan position (0.0 = top edge, 0.5 = centered, 1.0 = bottom edge). View-relative. */
    panY: number;
    /**
     * 2×2 orientation matrix [a, b, c, d] representing rotation and/or flip:
     *   | a  b |
     *   | c  d |
     *
     * The 8 possible states (D4 symmetry group):
     *   [1,0,0,1]   = 0° (identity)      [-1,0,0,1]  = flip horizontal
     *   [0,1,-1,0]  = 90° CW             [0,1,1,0]   = flip H + 90°
     *   [-1,0,0,-1] = 180°               [1,0,0,-1]  = flip vertical
     *   [0,-1,1,0]  = 270° CW            [0,-1,-1,0] = flip V + 90°
     *
     * Defaults to [1,0,0,1] (identity) when omitted.
     */
    orientation?: [number, number, number, number];
  };
  lockAspectRatio?: boolean;
  originalAspectRatio?: number;
}

export type ShapeCommand =
  | { op: 'moveTo'; x: number; y: number }
  | { op: 'lineTo'; x: number; y: number }
  | { op: 'curveTo'; c1x: number; c1y: number; c2x: number; c2y: number; x: number; y: number }
  | { op: 'closePath' }
  | { op: 'ellipse'; cx: number; cy: number; rx: number; ry: number };

export interface ShapeBorder {
  widthPt: number;
  color: string;
}

export interface ShapeSubpath {
  commands: ShapeCommand[];
  closed: boolean;
}

export interface ShapeContent {
  subpaths: ShapeSubpath[];
  fill: string | null;
  fillRule?: 'nonzero' | 'evenodd';
  border?: ShapeBorder;
}

/**
 * Style properties for a text run or default text style.
 * All fields are optional when used as run overrides.
 */
export interface TextStyle {
  fontFamily?: string;      // e.g. 'Arial'
  fontSize?: number;        // in pt (absolute), converted to px via PPI at render time
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  fill?: string;            // color hex, e.g. '#000000'
  underline?: boolean;
}

/**
 * A consecutive run of text sharing the same style.
 * The full text is reconstructed by concatenating all runs in order.
 */
export interface TextRun {
  text: string;                // the characters in this run (includes \n for line breaks)
  style?: Partial<TextStyle>;  // overrides vs. the element's defaultStyle
  /** Horizontal offset from text box left edge, in pt. Set by Fabric.js layout engine. */
  x?: number;
  /** Vertical baseline offset from text box top edge, in pt. Set by Fabric.js layout engine. */
  baselineY?: number;
}

/**
 * Content data specific to text elements.
 * Uses a runs-based model for rich text (mixed styles within the same element).
 */
export interface TextContent {
  runs: TextRun[];
  /** Base style applied to all runs; individual runs override specific fields. */
  defaultStyle: Required<TextStyle>;
  textAlign: 'left' | 'center' | 'right';
  /** Line height multiplier, e.g. 1.2 */
  lineHeight: number;
  /** Optional editor-only placeholder shown when runs contain no visible text. */
  placeholderText?: string;
  /** Optional editor-only placeholder vertical alignment within the text box. */
  placeholderVerticalAlign?: 'top' | 'center' | 'bottom';
}

/**
 * Normalized relative coordinates (0.0 to 1.0) representing a rectangle's edges.
 * x1: Left, y1: Top, x2: Right, y2: Bottom.
 */
export interface NormalizedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Shared properties for all visual elements placed on a spread.
 * Uses a discriminated union pattern via `type` + `content` to support
 * different element kinds (image, text, etc.).
 *
 * Each concrete element interface narrows `type` and `content` to its specific values.
 */
export interface BasePageElement {
  id: string;
  type: string;
  content: ImageContent | TextContent | ShapeContent;
  box: NormalizedRect;
  /** Clockwise rotation in degrees applied to the element frame. */
  rotation?: number;
  /** Stable identity of the Element Shadow preset applied to this Page Element. */
  shadowPreset?: string;
  /**
   * What this element is in the designed layout that made it. The next layout takes `decoration`
   * away, gives text another style, and gives photos their own style back.
   */
  layoutSlot?: LayoutSlot;
  /** For text and shapes of a designed layout: their color follows the album's theme. */
  themeColor?: ThemeColor;
}

/**
 * What a color is for. `ink` and `detail` are read on `paper`, `tint` and white. `onPanel` and
 * `panelDetail` are read on `panel`.
 */
export type ThemeRole = 'paper' | 'tint' | 'panel' | 'accent' | 'accent2' | 'ink' | 'detail' | 'onPanel' | 'panelDetail';

export interface ThemeColor {
  role: ThemeRole;
  /** The color without a theme. */
  own: string;
}

export type LayoutTextSlot = 'title' | 'subtitle' | 'caption';
export type LayoutSlot = LayoutTextSlot | 'photo' | 'decoration';

/** Outline of a photo frame. Without one, it is a rectangle. `arch` is round at the top only. */
export type FrameShape = 'rounded' | 'arch' | 'oval';

export interface ImagePageElement extends BasePageElement {
  type: 'image';
  content: ImageContent;
  frameShape?: FrameShape;
}

export interface TextPageElement extends BasePageElement {
  type: 'text';
  content: TextContent;
}

export interface ShapePageElement extends BasePageElement {
  type: 'shape';
  content: ShapeContent;
}

export type PageElement = ImagePageElement | TextPageElement | ShapePageElement;

/** Type guard: narrows PageElement to image element */
export function isImageElement(el: PageElement): el is ImagePageElement {
  return el.type === 'image';
}

/** Type guard: narrows PageElement to text element */
export function isTextElement(el: PageElement): el is TextPageElement {
  return el.type === 'text';
}

/** Type guard: narrows PageElement to shape element */
export function isShapeElement(el: PageElement): el is ShapePageElement {
  return el.type === 'shape';
}

// Position and Size kept for legacy use or general purposes if needed, 
// though box model is now preferred for PageElements.
export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Image stored in the album's image pool, imported from any photo source.
 * The combination of sourceId + sourceImageId uniquely identifies an image globally.
 */
export interface PoolImage {
  id: string;
  /** Identifies which photo source/provider this image came from (e.g., "google-photos", "dummy-colors") */
  sourceId: string;
  /** The unique ID of this image within its source (e.g., Google Photos media item ID) */
  sourceImageId: string;
  /** Asset ID of the image bytes. URLs are derived with `assetUrl` and never stored. */
  assetId: string;
  filename: string;
  mimeType: string;
  /** Original width of the image in pixels (full resolution) */
  width?: number;
  /** Original height of the image in pixels (full resolution) */
  height?: number;
  /** Actual width of the thumbnail image in pixels */
  thumbnailWidth?: number;
  /** Actual height of the thumbnail image in pixels */
  thumbnailHeight?: number;
  createdAt?: number;
  /** Set if this is the still of a video. */
  video?: VideoRef;
  /** Tags of the user, see `Album.tags`. */
  tagIds?: string[];
}

// App state types
export interface AppState {
  album: Album;
  currentPageIndex: number;
  selectedElementId: string | null;
  activeSidePanelTab: 'navigator' | 'images' | 'shapes' | 'properties' | 'templates' | null;
  activeSourceId: string | null;
  isSnappingEnabled: boolean;
}

export interface SelectionState {
  type: 'none' | 'page' | 'element';
  pageId?: string;
  elementId?: string;
}

// Action types for state management
export type AlbumAction =
  | { type: 'SET_ALBUM'; payload: Album }
  | { type: 'SET_NAME'; payload: string }
  | { type: 'SET_SETTINGS'; payload: Partial<AlbumSettings> }
  | { type: 'ADD_SPREAD'; payload?: Record<string, never> }
  | { type: 'ADD_SPREADS'; payload?: { count?: number } }
  | { type: 'DELETE_SPREAD'; payload: string }
  | { type: 'REORDER_SPREADS'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'UPDATE_SPREAD'; payload: { spreadId: string; updates: Partial<Spread> } }
  | { type: 'ADD_ELEMENT'; payload: { spreadId: string; element: PageElement } }
  | { type: 'UPDATE_ELEMENT'; payload: { spreadId: string; elementId: string; updates: Partial<PageElement> } }
  | { type: 'DELETE_ELEMENT'; payload: { spreadId: string; elementId: string } }
  | { type: 'MOVE_ELEMENT'; payload: { fromSpreadId: string; toSpreadId: string; elementId: string } }
  | { type: 'ADD_TO_POOL'; payload: PoolImage[] }
  | { type: 'REMOVE_FROM_POOL'; payload: string }
  | { type: 'CLEAR_POOL' };

// Export types
export interface ExportOptions {
  format: 'png' | 'jpeg';
  quality: number;
  includePageNumbers: boolean;
  filenamePrefix: string;
}

export interface ExportProgress {
  currentPage: number;
  totalPages: number;
  status: 'idle' | 'exporting' | 'complete' | 'error';
  error?: string;
}

export * from './template';
