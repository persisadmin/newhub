/**
 * Drawing intelligence — shared types.
 *
 * A tender PDF often bundles prose, forms, structural/architectural drawings
 * and photos. Scanned drawing pages carry zero text layer, so the normal
 * transcription path yields nothing usable. These types describe the extra
 * pass that reads drawing pages tile-by-tile with a vision model and lifts
 * material quantities into the BOQ.
 */

/** What a rendered page looks like, decided locally (no tokens spent). */
export type DrawingPageKind = "text" | "form" | "photo" | "drawing";

/** Geometry metrics measured from a low-resolution grayscale render. */
export interface PageMetrics {
  page: number;
  /** Fraction of dark pixels (0–1). */
  inkRatio: number;
  /** Vertical rules that span > 35% of page height (title block, schedule columns). */
  verticalRules: number;
  /** Horizontal rules that span > 35% of page width (schedule rows, frames). */
  horizontalRules: number;
  /** Sample rows that look like running text (many short dark runs). */
  textRows: number;
  /** Sample rows dominated by a long continuous dark run (drawn linework). */
  drawnRows: number;
  /** Longest continuous horizontal dark run, as a fraction of page width. */
  longestRun: number;
  kind: DrawingPageKind;
}

/** A rectangle in rendered-page pixels. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrawingTile {
  id: string;
  /** "title" | "plan" | "schedule" — what this crop is for. */
  role: "title" | "plan" | "schedule";
  rect: CropRect;
  legibility?: "clear" | "partial" | "poor";
  warnings?: string[];
}

/** A dimension figure read off the sheet, in millimetres. */
export interface DrawingDimension {
  /** Member/mark the dimension belongs to ("B1", "grid 1-2", "wall W3"). */
  mark?: string | null;
  valueMm: number;
  /** Free-text context from the sheet ("bay width", "overhang", "height"). */
  context?: string | null;
  /**
   * "printed"  — the number is written on the sheet as a dimension figure.
   * "measured" — measured off the drawing geometry (needs a scale; never trusted
   *              without human review).
   */
  basis: "printed" | "measured";
}

/** A material quantity lifted from a drawing page. */
export interface DrawingQuantity {
  description: string;
  quantity: number;
  unit: string;
  /**
   * "printed"  — a schedule or explicit callout states the quantity.
   * "derived"  — computed from dimension figures (e.g. beam length × section).
   * Both are literal-source quantities; "derived" always needs review.
   */
  basis: "printed" | "derived";
  /** Show the arithmetic: "0.25 × 0.50 × 6.00 × 4 members = 3.00". */
  derivation?: string | null;
  /** Section/trade the quantity belongs to, when the sheet implies one. */
  section?: string | null;
  /** Drawing mark it came from. */
  mark?: string | null;
  /** The tile whose pixels support this quantity (provenance). */
  tileId?: string | null;
}

/** Title-block facts read from a drawing sheet. */
export interface DrawingSheetInfo {
  drawingNo?: string | null;
  title?: string | null;
  revision?: string | null;
  scale?: string | null;
}

/** Everything extracted from one drawing page. */
export interface DrawingPageResult {
  page: number;
  kind: DrawingPageKind;
  metrics: PageMetrics;
  sheet: DrawingSheetInfo;
  notes: string[];
  gridLabels: string[];
  memberMarks: string[];
  dimensions: DrawingDimension[];
  quantities: DrawingQuantity[];
  tiles: DrawingTile[];
  legibility: "clear" | "partial" | "poor";
  warnings: string[];
  /** Populated when extraction failed for this page. */
  error?: string;
}

/** Summary written back onto the project for display + provenance. */
export interface DrawingExtractionSummary {
  pagesScanned: number;
  drawingPages: number;
  tilesRead: number;
  quantities: number;
  printedQuantities: number;
  derivedQuantities: number;
  warnings: number;
  provider?: string;
}
