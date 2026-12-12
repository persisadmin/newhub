/**
 * Turning extracted drawing quantities into BOQ lines.
 *
 * Rules encoded here (not in the model):
 *   - A drawing line never replaces a measured BOQ line. If the prose BOQ has
 *     the same item, the prose description wins and the drawing only fills a
 *     missing quantity.
 *   - Each drawing line carries provenance: page, sheet title, drawing number,
 *     tile, basis and (for derived lines) the arithmetic.
 *   - Lines whose quantity is derived are marked for review, never auto-priced
 *     silently.
 */
import { normaliseDescription } from "@/lib/domain/pricing/normalise";
import type { ParsedBoqLine } from "@/lib/services/extraction";
import type { DrawingPageResult, DrawingQuantity } from "./types";

export interface DrawingProvenance {
  page: number;
  drawingNo?: string | null;
  sheetTitle?: string | null;
  tileId?: string | null;
  basis: "printed" | "derived";
  derivation?: string | null;
  mark?: string | null;
}

export type DrawingBoqLine = ParsedBoqLine & {
  source: "drawing";
  drawingRef: DrawingProvenance;
};

/** A BOQ line as passed around the pipeline (text or drawing sourced). */
export type SourceBoqLine = ParsedBoqLine & {
  source?: "text" | "drawing";
  drawingRef?: DrawingProvenance;
};

const SECTION_ORDER = [
  "preliminaries",
  "concrete",
  "reinforcement",
  "formwork",
  "masonry",
  "structural steel",
  "roofing",
  "waterproofing",
  "doors windows",
  "finishes",
  "plumbing",
  "electrical",
  "external works",
];

function sectionRank(section?: string | null): number {
  if (!section) return SECTION_ORDER.length;
  const s = section.toLowerCase();
  const i = SECTION_ORDER.findIndex((k) => s.includes(k.split(" ")[0]));
  return i === -1 ? SECTION_ORDER.length : i;
}

/** Map drawing quantities from all read pages into BOQ lines. */
export function drawingToBoqLines(pages: DrawingPageResult[]): DrawingBoqLine[] {
  const out: DrawingBoqLine[] = [];
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  for (const page of sorted) {
    const quantities = [...page.quantities].sort(
      (a, b) => sectionRank(a.section) - sectionRank(b.section) || a.description.localeCompare(b.description)
    );
    for (let i = 0; i < quantities.length; i++) {
      const q = quantities[i];
      out.push(toLine(q, page, i + 1));
    }
  }
  return out;
}

function toLine(q: DrawingQuantity, page: DrawingPageResult, index: number): DrawingBoqLine {
  return {
    itemNo: `DWG${page.page}.${index}`,
    description: q.description,
    quantity: q.quantity,
    unit: unitForBoq(q.unit),
    section: q.section ?? "Drawing take-off",
    source: "drawing",
    drawingRef: {
      page: page.page,
      drawingNo: page.sheet.drawingNo ?? null,
      sheetTitle: page.sheet.title ?? null,
      tileId: q.tileId ?? null,
      basis: q.basis,
      derivation: q.derivation ?? null,
      mark: q.mark ?? null,
    },
  };
}

/**
 * BOQ units are the human-facing ones used across the app ("nos", "m2", "m3").
 * Drawing extraction works in the compact vocabulary; map it here.
 */
export function unitForBoq(unit: string): string {
  const map: Record<string, string> = {
    no: "nos",
    nr: "nos",
    m: "m",
    lm: "m",
    m2: "m2",
    m3: "m3",
    kg: "kg",
    tonne: "tonne",
    set: "set",
    lot: "lot",
    ls: "L.S",
    mm: "mm",
    item: "item",
    day: "day",
  };
  return map[unit.toLowerCase()] ?? unit;
}

/**
 * Fold drawing lines into the textual BOQ.
 *
 * - Prose line with the same normalised description: keep prose wording; if it
 *   has no quantity and the drawing does, adopt the drawing quantity and
 *   provenance (the prose schedule was incomplete, the drawing fills the gap).
 * - Otherwise append the drawing line at the end of its section.
 */
export function mergeIntoBoq(textLines: SourceBoqLine[], drawingLines: DrawingBoqLine[]): SourceBoqLine[] {
  const merged: SourceBoqLine[] = textLines.map((l) => ({ ...l, source: l.source ?? "text" }));
  const index = new Map<string, number>();
  merged.forEach((l, i) => {
    const key = normaliseDescription(l.description);
    if (key && !index.has(key)) index.set(key, i);
  });

  /**
   * Fuzzy fallback. A drawing callout ("Tingkap casement 1200x1200") and a prose
   * line ("Tingkap casement 1200mm x 1200mm aluminium") describe the same item in
   * different words. Matching on words alone fails (Jaccard ≈ 0.29), so compare
   * the word set for containment and require the numbers to agree: a window
   * callout and a window BOQ line with the same size are the same item, while
   * "concrete G30" and "concrete G35" are not.
   */
  function splitTokens(description: string): { words: Set<string>; numbers: Set<number> } {
    const tokens = normaliseDescription(description).split(" ").filter(Boolean);
    const words = new Set<string>();
    const numbers = new Set<number>();
    for (const t of tokens) {
      if (/\d/.test(t)) {
        for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) numbers.add(Number(m[0]));
      } else {
        words.add(t);
      }
    }
    return { words, numbers };
  }

  const textTokens = merged.map((l) => splitTokens(l.description));

  function fuzzyIndex(description: string, unit: string | null): number | undefined {
    const want = splitTokens(description);
    if (want.words.size < 2) return undefined; // too generic to match safely
    let best = -1;
    let bestScore = 0;
    merged.forEach((l, i) => {
      if (l.quantity !== null && l.quantity !== undefined) return; // nothing to fill
      const lu = (l.unit ?? "").toLowerCase();
      if (lu && unit && lu !== unit.toLowerCase()) return;
      const have = textTokens[i];
      if (!have || have.words.size === 0) return;
      // Numbers must agree when both sides state any.
      if (want.numbers.size && have.numbers.size) {
        let shared = 0;
        for (const n of want.numbers) if (have.numbers.has(n)) shared++;
        if (shared === 0) return;
      }
      let found = 0;
      for (const w of want.words) if (have.words.has(w)) found++;
      const score = found / want.words.size;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    return bestScore >= 0.75 ? best : undefined;
  }

  for (const d of drawingLines) {
    const key = normaliseDescription(d.description);
    const at = (key ? index.get(key) : undefined) ?? fuzzyIndex(d.description, d.unit);
    if (at !== undefined) {
      const target = merged[at];
      const targetUnit = (target.unit ?? "").toLowerCase();
      const unitMatches = !targetUnit || targetUnit === (d.unit ?? "").toLowerCase();
      if (unitMatches && (target.quantity === null || target.quantity === undefined)) {
        merged[at] = {
          ...target,
          quantity: d.quantity,
          unit: target.unit ?? d.unit,
          drawingRef: d.drawingRef,
        };
      }
      // A prose line that already has a quantity is left untouched: a measured
      // BOQ always outranks a drawing take-off.
      continue;
    }
    merged.push(d);
    if (key) index.set(key, merged.length - 1);
  }
  return merged;
}
