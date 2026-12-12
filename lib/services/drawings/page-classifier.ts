/**
 * Page classification by a vision model, one small thumbnail per page.
 *
 * Why not geometry alone: a scanned tender mixes prose, forms, ruled tables,
 * photos and structural sheets on identical A4 pages. A ruled document checklist
 * and a beam framing plan produce nearly the same ink/rule statistics — a
 * hand-tuned threshold set mislabels both (verified on a 26-page sample: 8 of 26
 * pages were called "drawing" when only 4 were).
 *
 * A ~600 px thumbnail is enough for the model to say which of four things a page
 * is. Cost is tiny (one short call per page, ~250–400 prompt tokens each) and it
 * is the difference between reading the right sheets and reading the form.
 */
import { logger } from "@/lib/logger";
import { chat } from "@/lib/services/llm/providers";
import { renderCropPng } from "./render";
import type { DrawingPageKind } from "./types";

export interface PageVerdict {
  page: number;
  kind: DrawingPageKind;
  /** What the page is, in a few words ("beam framing plan", "document checklist"). */
  label: string;
  confidence: number;
}

const CLASSIFY_PROMPT = `Classify this page from a Malaysian tender document.

Answer with ONLY this JSON:
{"kind": "drawing" | "form" | "text" | "photo", "label": "3-6 word description", "confidence": 0.0-1.0}

Definitions:
- "drawing": an engineering or architectural drawing sheet. Long construction lines, plans, elevations, sections, details, grid lines, dimension lines, member marks, title block, schedules of members. Includes concept sketches with elevation/plan views and hand-lettered notes.
- "form": a printed form, checklist, table of document requirements, bill of quantities table, tender form, or letterhead page whose content is ruled boxes and typed text. No construction linework.
- "text": a page that is mostly running prose (conditions, specifications, instructions).
- "photo": a site photograph or a picture that is not line art.

Be strict: ruled tables and document checklists are "form", not "drawing" — even when they contain many horizontal lines. Construction drawings always show geometry (walls, beams, spans, dimensions) rather than only rows of text.`;

/** Render a small thumbnail for classification. */
async function thumbnail(pdfPath: string, page: number, info: { size: { widthPt: number; heightPt: number } }): Promise<Buffer> {
  // 600 px on the long edge is plenty for a page-type decision.
  const longIn = Math.max(info.size.widthPt, info.size.heightPt) / 72;
  const dpi = Math.max(72, Math.min(150, Math.round(600 / longIn)));
  return renderCropPng(pdfPath, { page, x: 0, y: 0, width: 1, height: 1, dpi }, { pages: 1, size: info.size });
}

function parseVerdict(raw: string, page: number): PageVerdict {
  const m = raw.match(/\{[\s\S]*\}/);
  let kind: DrawingPageKind = "text";
  let label = "";
  let confidence = 0.5;
  if (m) {
    try {
      const j = JSON.parse(m[0]) as { kind?: string; label?: string; confidence?: number };
      const k = String(j.kind ?? "").toLowerCase();
      if (k === "drawing" || k === "form" || k === "text" || k === "photo") kind = k;
      label = typeof j.label === "string" ? j.label.slice(0, 80) : "";
      if (typeof j.confidence === "number") confidence = Math.max(0, Math.min(1, j.confidence));
    } catch {
      /* fall through to keyword sniffing */
    }
  }
  if (!m || kind === "text") {
    const lower = raw.toLowerCase();
    if (lower.includes("drawing")) kind = "drawing";
    else if (lower.includes("photo")) kind = "photo";
    else if (lower.includes("form") || lower.includes("table")) kind = "form";
  }
  return { page, kind, label, confidence };
}

/**
 * Classify a set of pages. Runs calls concurrently with a small cap so a
 * 30-page tender does not serialize 30 requests.
 */
export async function classifyPagesWithVision(
  pdfPath: string,
  info: { size: { widthPt: number; heightPt: number } },
  pages: number[],
  opts: { concurrency?: number } = {}
): Promise<PageVerdict[]> {
  const concurrency = Math.max(1, Math.min(6, opts.concurrency ?? 4));
  const queue = [...pages];
  const out: PageVerdict[] = [];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (;;) {
      const page = queue.shift();
      if (page === undefined) return;
      try {
        const png = await thumbnail(pdfPath, page, info);
        const raw = await chat(
          [
            {
              role: "user",
              content: [
                { type: "image_url", image_url: { url: `data:image/png;base64,${png.toString("base64")}` } },
                { type: "text", text: CLASSIFY_PROMPT },
              ],
            },
          ],
          200,
          `drawing-classify-p${page}`,
          { vision: true }
        );
        out.push(parseVerdict(raw, page));
      } catch (err) {
        logger.warn("drawing.classify_failed", { page, error: String(err) });
        out.push({ page, kind: "text", label: "unclassified", confidence: 0 });
      }
    }
  });
  await Promise.all(workers);
  return out.sort((a, b) => a.page - b.page);
}
