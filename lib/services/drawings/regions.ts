/**
 * Locating drawing-specific regions on a page without spending tokens.
 *
 * A bar bending / door-window schedule is a block of closely spaced horizontal
 * rules. Reading it as its own crop beats hoping a plan tile happens to cover
 * it, because the model then sees whole rows instead of fragments.
 *
 * All coordinates returned here are page fractions (0–1), ready for
 * renderCropPng.
 */
import type { GrayPage } from "./render";
import type { CropRect } from "./types";

const DARK = 140;

export interface Band {
  /** Region containing the ruled block, in page fractions. */
  rect: CropRect;
  /** Number of rule rows found inside it. */
  ruleRows: number;
}

/**
 * Find the densest band of horizontal rules on the page (a schedule table).
 * Returns null when the page has no table-like block.
 */
export function findScheduleBand(page: GrayPage, opts: { minRuleRows?: number } = {}): Band | null {
  const { width, height, pixels } = page;
  const minRun = Math.max(12, Math.round(width * 0.12));
  const ruled: number[] = [];

  for (let y = 0; y < height; y++) {
    const base = y * width;
    let run = 0;
    let longest = 0;
    for (let x = 0; x < width; x++) {
      if (pixels[base + x] < DARK) {
        run++;
        if (run > longest) longest = run;
      } else run = 0;
    }
    if (longest >= minRun) ruled.push(y);
  }
  if (ruled.length < (opts.minRuleRows ?? 5)) return null;

  // Group ruled rows into bands: a gap larger than 3% of the height breaks a group.
  const maxGap = Math.round(height * 0.03);
  const groups: { start: number; end: number; count: number }[] = [];
  for (const y of ruled) {
    const g = groups[groups.length - 1];
    if (g && y - g.end <= maxGap) {
      g.end = y;
      g.count++;
    } else {
      groups.push({ start: y, end: y, count: 1 });
    }
  }

  // Prefer the group with the most rule rows, then the widest span.
  const best = groups.reduce<{ start: number; end: number; count: number } | null>(
    (acc, g) => (!acc || g.count > acc.count || (g.count === acc.count && g.end - g.start > acc.end - acc.start) ? g : acc),
    null
  );
  if (!best || best.count < (opts.minRuleRows ?? 5)) return null;

  // The table's columns usually extend a little past the widest rule; widen the
  // band horizontally by 6% each side and vertically by one rule pitch.
  const pitch = Math.max(4, Math.round((best.end - best.start) / Math.max(1, best.count - 1)));
  const pad = Math.max(pitch * 2, Math.round(height * 0.02));
  const y0 = Math.max(0, best.start - pad);
  const y1 = Math.min(height, best.end + pad);
  return {
    rect: { x: 0, y: y0 / height, width: 1, height: (y1 - y0) / height },
    ruleRows: best.count,
  };
}

/**
 * Split a page into overlapping tiles at a target pixel size.
 *
 * Overlap matters: a member mark often sits right on a tile boundary, and a
 * cut dimension chain is worse than a duplicated one (duplicates are merged
 * later; a truncated number is lost).
 */
export function planTiles(
  page: { width: number; height: number },
  opts: { cols?: number; rows?: number; overlap?: number } = {}
): CropRect[] {
  const cols = opts.cols ?? 2;
  const rows = opts.rows ?? 2;
  const overlap = opts.overlap ?? 0.12;
  const rects: CropRect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const w = 1 / cols;
      const h = 1 / rows;
      const x = Math.max(0, c * w - (c > 0 ? w * overlap : 0));
      const y = Math.max(0, r * h - (r > 0 ? h * overlap : 0));
      const right = Math.min(1, (c + 1) * w + (c < cols - 1 ? w * overlap : 0));
      const bottom = Math.min(1, (r + 1) * h + (r < rows - 1 ? h * overlap : 0));
      rects.push({ x, y, width: right - x, height: bottom - y });
    }
  }
  return rects;
}

/** Standard title-block band: bottom-right strip (Malaysian convention). */
export function titleBand(): CropRect {
  return { x: 0.55, y: 0.86, width: 0.45, height: 0.14 };
}

/**
 * Wide header strip.
 *
 * Concept and sketch sheets often have no title block at all: the sheet name is
 * printed across the top ("LUKISAN KONSEP", "PANDANGAN HADAPAN"). 18% of the
 * height covers that band without swallowing half the linework.
 */
export function headerBand(): CropRect {
  return { x: 0, y: 0, width: 1, height: 0.18 };
}
