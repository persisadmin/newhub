/**
 * Page classification — decide which pages of a tender PDF are drawings.
 *
 * Runs entirely locally on a 100 DPI grayscale render: no LLM, no tokens, no
 * charge. The signals are geometric, not textual, so it works on scans with no
 * text layer at all (which is the normal case for Malaysian structural sheets).
 *
 * Signals, per page:
 *   - inkRatio      : dark pixel fraction. Photos sit high (>15%), prose 1–6%.
 *   - verticalRules : columns spanning >35% of the page height. Drawings and
 *                     ruled schedules have them; prose almost never does.
 *   - horizontalRules: rows spanning >35% of the width (frames, schedule rows).
 *   - drawnRows     : sampled rows dominated by a single long dark run — drawn
 *                     linework rather than glyphs.
 *   - textRows      : sampled rows with many short dark runs — running text.
 *
 * A page is a drawing when it has real line structure (rules or drawn rows)
 * and is not dominated by continuous-tone photographic content.
 */
import type { DrawingPageKind, PageMetrics } from "./types";

const DARK = 140;
const RULE_SPAN = 0.25;

/**
 * Geometry is a cheap prefilter and a ranking signal, never the final word.
 *
 * Scanned Malaysian tenders mix prose, forms, tables, photos and drawings on the
 * same A4 page size, and a hand-tuned rule set cannot separate "form with ruled
 * boxes" from "framing plan with grid lines" reliably. So:
 *   - `prefilterKind` drops obvious non-drawings (photos, near-blank pages).
 *   - `geometryScore` orders the rest, so a page cap never wastes the budget on
 *     forms when real sheets are waiting.
 *   - `classifyPagesWithVision` (below) makes the actual decision.
 */
export function classifyMetrics(m: Omit<PageMetrics, "kind">): DrawingPageKind {
  // Continuous-tone page: mostly mid/light pixels everywhere, few crisp rules.
  const photographic = m.inkRatio > 0.15 && m.verticalRules + m.horizontalRules <= 1 && m.drawnRows < 10;
  if (photographic) return "photo";

  const hasFrame = m.verticalRules >= 2 || m.horizontalRules >= 3;
  const hasLinework = m.drawnRows >= 12 || m.longestRun >= 0.5;
  const texty = m.textRows > 0 && m.textRows > m.drawnRows * 1.5;

  if (hasFrame && hasLinework) return "drawing";
  if (hasFrame && !texty && m.drawnRows >= 4) return "drawing";
  if (!hasFrame && hasLinework && m.textRows < 8) return "drawing";
  // Form-like pages: some rules (boxes) but no drawn linework.
  if (m.horizontalRules >= 3 || m.verticalRules >= 3) return "form";
  return "text";
}

/**
 * Likelihood that a page is an engineering drawing, 0–1.
 *
 * Linework density dominates; text density subtracts. Used only for ordering
 * candidates, so an imperfect score is harmless.
 */
export function geometryScore(m: Omit<PageMetrics, "kind">): number {
  const linework = Math.min(1, (m.drawnRows / 60) * 0.6 + Math.min(m.longestRun, 1) * 0.4);
  const textPenalty = Math.min(1, m.textRows / 200);
  const ruleBoost = Math.min(1, (m.verticalRules + m.horizontalRules) / 12) * 0.25;
  const photoPenalty = m.inkRatio > 0.15 ? 0.5 : 0;
  return Math.max(0, Math.min(1, linework * 0.75 + ruleBoost + 0.15 - textPenalty * 0.45 - photoPenalty));
}

/** Pages worth sending to the vision classifier at all. */
export function prefilterKind(m: Omit<PageMetrics, "kind">): "skip" | "candidate" {
  if (m.inkRatio < 0.004) return "skip"; // blank page
  if (m.inkRatio > 0.2) return "skip"; // photo / solid fill
  return "candidate";
}

/** Measure one rendered grayscale page. */
export function measurePage(page: number, width: number, height: number, px: Buffer): PageMetrics {
  let dark = 0;
  for (let i = 0; i < px.length; i++) if (px[i] < DARK) dark++;
  const inkRatio = dark / (width * height);

  // Vertical rules: per column, count runs of dark >= 35% of the page height.
  const minV = Math.max(8, Math.round(height * RULE_SPAN));
  let verticalRules = 0;
  for (let x = 0; x < width; x++) {
    let run = 0;
    for (let y = 0; y < height; y++) {
      if (px[y * width + x] < DARK) {
        run++;
        if (run === minV) verticalRules++;
      } else run = 0;
    }
  }

  // Horizontal rules: per row, runs of dark >= 35% of the width.
  const minH = Math.max(8, Math.round(width * RULE_SPAN));
  let horizontalRules = 0;
  for (let y = 0; y < height; y++) {
    const base = y * width;
    let run = 0;
    for (let x = 0; x < width; x++) {
      if (px[base + x] < DARK) {
        run++;
        if (run === minH) horizontalRules++;
      } else run = 0;
    }
  }

  // Sample every 2nd row: text rows vs drawn rows, and the longest dark run.
  let textRows = 0;
  let drawnRows = 0;
  let longestRun = 0;
  const STEP = 2;
  for (let y = 0; y < height; y += STEP) {
    const base = y * width;
    let runs = 0;
    let longest = 0;
    let run = 0;
    for (let x = 0; x < width; x++) {
      if (px[base + x] < DARK) {
        run++;
        if (run > longest) longest = run;
      } else {
        if (run) runs++;
        run = 0;
      }
    }
    if (run) runs++;
    if (longest > longestRun) longestRun = longest;
    const longFrac = longest / width;
    if (runs >= 12 && longest < Math.max(10, width * 0.02)) textRows++;
    else if (longFrac > 0.065) drawnRows++;
  }

  const metrics: Omit<PageMetrics, "kind"> = {
    page,
    inkRatio,
    verticalRules,
    horizontalRules,
    textRows,
    drawnRows,
    longestRun: longestRun / width,
  };
  return { ...metrics, kind: classifyMetrics(metrics) };
}
