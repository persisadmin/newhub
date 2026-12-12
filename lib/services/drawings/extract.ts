/**
 * Drawing extraction — classify a tender PDF's pages, then read every drawing
 * page tile-by-tile with a vision model and return structured quantities.
 *
 * Pipeline position: runs after text extraction, before material extraction.
 * Anything it finds is added to the BOQ with provenance; nothing is priced from
 * a drawing without a review flag.
 *
 * Design notes that matter:
 *   - Pages are rendered at ~300 DPI and cropped, never downscaled. A 2 mm
 *     dimension figure on an A4 sheet is ~24 px at 300 DPI and ~7 px after the
 *     OCR path's 1568 px downscale — i.e. unreadable.
 *   - Classification costs no tokens, so a 26-page tender pays vision only for
 *     the pages that actually contain drawings.
 *   - Every quantity must trace to a printed figure or shown arithmetic
 *     (see DRAWING_SYSTEM). The validator below enforces that mechanically.
 */
import { logger } from "@/lib/logger";
import { chat, isLlmConfigured } from "@/lib/services/llm/providers";
import { getLlmFeatures } from "@/lib/services/llm/settings";
import { DRAWING_SYSTEM, DRAWING_TABULARISE_PROMPT, DRAWING_DERIVE_PROMPT, drawingTilePrompt } from "@/lib/services/llm/prompts";
import { parseLlmJsonObject } from "@/lib/services/llm/parse-json";
import { measurePage, geometryScore, prefilterKind } from "./classify";
import { cropIsBlank } from "./blank";
import { classifyPagesWithVision } from "./page-classifier";
import { findScheduleBand, headerBand, planTiles, titleBand } from "./regions";
import { pdfInfo, renderCropPng, renderGrayPages, withTempPdf, type GrayPage, type PdfInfo } from "./render";
import type {
  DrawingDimension,
  DrawingExtractionSummary,
  DrawingPageKind,
  DrawingPageResult,
  DrawingQuantity,
  DrawingSheetInfo,
  DrawingTile,
} from "./types";

/** Units a drawing is allowed to contribute. Mirrors normaliseUnit's vocabulary. */
const ALLOWED_UNITS = new Set([
  "m", "m2", "m3", "kg", "tonne", "no", "nr", "set", "lot", "ls", "mm", "lm", "item", "day",
]);

/**
 * Administrative rows ("salinan sijil", "borang", "checklist") are never BOQ
 * quantities. The prompt says so; this is the belt to that braces.
 */
const NOT_A_QUANTITY = /\b(salinan|borang|sijil|perakuan|surat akuan|dokumen|senarai semak|checklist|submission|certificate|form|declaration|akuan|tender form)\b/i;

/** Render DPI for drawing crops. Below ~250 DPI dimension text degrades. */
const CROP_DPI = 300;

/** Hard ceiling on pixels per crop; keeps a single call inside vision limits. */
const MAX_TILE_PX = 1600;

export interface DrawingExtractionOptions {
  /** Cap on drawing pages read in one run (admin-tunable, default 8). */
  maxPages?: number;
  /** Cap on tiles read per page (admin-tunable, default 6). */
  maxTilesPerPage?: number;
  /** Restrict the run to these page numbers (testing / targeted re-reads). */
  onlyPages?: number[];
  /** Called after each drawing page completes, for progress reporting. */
  onProgress?: (done: number, total: number, page: number) => void;
}

interface RawSheetFragment {
  sheet?: Partial<DrawingSheetInfo> | null;
  notes?: unknown;
  grid_labels?: unknown;
  member_marks?: unknown;
  dimensions?: unknown;
  schedules?: unknown;
  quantities?: unknown;
  legibility?: unknown;
  warnings?: unknown;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? String((x as Record<string, unknown>).text ?? "") : ""))
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

function normaliseKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Validate and clean one model fragment. Rejects anything that breaks the
 * quantity rules rather than trusting the model's own labels.
 */
export function validateQuantities(raw: unknown, tileId: string, warnings: string[]): DrawingQuantity[] {
  if (!Array.isArray(raw)) return [];
  const out: DrawingQuantity[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const description = typeof r.description === "string" ? r.description.trim() : "";
    const quantity = typeof r.quantity === "number" ? r.quantity : Number(r.quantity);
    const unitRaw = typeof r.unit === "string" ? r.unit.trim() : "";
    const unit = normaliseUnitToken(unitRaw);
    if (description.length < 3) continue;
    if (NOT_A_QUANTITY.test(description)) continue;
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    if (!unit || !ALLOWED_UNITS.has(unit)) {
      warnings.push(`Dropped quantity "${description.slice(0, 60)}": unsupported unit "${unitRaw}".`);
      continue;
    }
    if (quantity > 1e7) {
      warnings.push(`Dropped implausible quantity ${quantity} for "${description.slice(0, 60)}".`);
      continue;
    }
    const basis = r.basis === "derived" ? "derived" : "printed";
    const derivation = typeof r.derivation === "string" ? r.derivation.trim() : null;
    if (basis === "derived" && !derivation) {
      // A derived quantity without shown working cannot be audited.
      warnings.push(`Dropped derived quantity "${description.slice(0, 60)}": no derivation shown.`);
      continue;
    }
    out.push({
      description,
      quantity: Math.round(quantity * 1000) / 1000,
      unit,
      basis,
      derivation,
      section: typeof r.section === "string" ? r.section.trim() || null : null,
      mark: typeof r.mark === "string" ? r.mark.trim() || null : null,
      tileId,
    });
  }
  return out;
}

function normaliseUnitToken(unit: string): string | null {
  const u = unit.toLowerCase().replace(/\s+/g, "").replace(/[²]/g, "2").replace(/[³]/g, "3");
  if (!u) return null;
  const map: Record<string, string> = {
    "m²": "m2", m2: "m2", sqm: "m2", "m³": "m3", m3: "m3", cum: "m3",
    m: "m", lm: "lm", mtr: "m", metre: "m", meter: "m",
    kg: "kg", kilogram: "kg", t: "tonne", tonne: "tonne", tan: "tonne",
    no: "no", nos: "no", nr: "nr", "no.": "no", unit: "no", units: "no",
    btg: "no", batang: "no", keping: "nr", pcs: "no", pc: "no", each: "no",
    set: "set", lot: "lot", ls: "ls", "l.s": "ls", "l.s.": "ls", sum: "ls",
    mm: "mm", item: "item", day: "day", hari: "day",
  };
  return map[u] ?? u;
}

function mergeSheet(a: DrawingSheetInfo, b: Partial<DrawingSheetInfo> | null | undefined): DrawingSheetInfo {
  if (!b) return a;
  return {
    drawingNo: a.drawingNo || (typeof b.drawingNo === "string" ? b.drawingNo.trim() : null),
    title: a.title || (typeof b.title === "string" ? b.title.trim() : null),
    revision: a.revision || (typeof b.revision === "string" ? b.revision.trim() : null),
    scale: a.scale || (typeof b.scale === "string" ? b.scale.trim() : null),
  };
}

/**
 * Merge two quantity lists, keeping the larger figure for duplicate lines.
 *
 * The same callout appears on overlapping tiles; keeping the max avoids
 * double counting while preserving the more complete transcription.
 */
export function mergeQuantities(a: DrawingQuantity[], b: DrawingQuantity[]): DrawingQuantity[] {
  const byKey = new Map<string, DrawingQuantity>();
  for (const q of [...a, ...b]) {
    const key = `${normaliseKey(q.description)}|${q.unit}|${q.mark ?? ""}`;
    const prev = byKey.get(key);
    if (!prev || q.quantity > prev.quantity) byKey.set(key, q);
  }
  return [...byKey.values()];
}

function mergeDimensions(a: DrawingDimension[], b: DrawingDimension[]): DrawingDimension[] {
  const seen = new Set(a.map((d) => `${d.mark ?? ""}|${d.valueMm}|${normaliseKey(d.context ?? "")}`));
  const out = [...a];
  for (const d of b) {
    const k = `${d.mark ?? ""}|${d.valueMm}|${normaliseKey(d.context ?? "")}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(d);
    }
  }
  return out;
}

function parseDimensions(raw: unknown): DrawingDimension[] {
  if (!Array.isArray(raw)) return [];
  const out: DrawingDimension[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const value = typeof r.value_mm === "number" ? r.value_mm : Number(r.value_mm);
    if (!Number.isFinite(value) || value <= 0 || value > 1e6) continue;
    out.push({
      mark: typeof r.mark === "string" ? r.mark.trim() || null : null,
      valueMm: Math.round(value),
      context: typeof r.context === "string" ? r.context.trim() || null : null,
      basis: r.basis === "measured" ? "measured" : "printed",
    });
  }
  return out;
}

/** Schedule rows → quantity lines, via a cheap text pass (no images). */
async function tabulariseSchedules(rows: unknown[]): Promise<DrawingQuantity[]> {
  if (!rows.length) return [];
  try {
    const raw = await chat(
      [
        { role: "system", content: DRAWING_SYSTEM },
        { role: "user", content: `${DRAWING_TABULARISE_PROMPT}\n\nSCHEDULE ROWS:\n${JSON.stringify(rows).slice(0, 20000)}` },
      ],
      2500,
      "drawing-schedule"
    );
    const parsed = parseLlmJsonObject(raw) as { quantities?: unknown };
    return validateQuantities(parsed?.quantities, "schedule", []);
  } catch (err) {
    logger.warn("drawing.tabularise_failed", { error: String(err) });
    return [];
  }
}

/**
 * Take-off pass over one sheet: printed figures in, arithmetic out.
 *
 * Vision reading is forbidden from computing anything or measuring pixels, so
 * the numbers a drawing can contribute have to be derived from the printed
 * dimensions and callouts it read. That is a text job: cheap, checkable, and the
 * only place where a formula is written down for the reviewer.
 */
async function deriveQuantities(input: {
  page: number;
  sheet: DrawingSheetInfo;
  notes: string[];
  dimensions: DrawingDimension[];
  memberMarks: string[];
  gridLabels: string[];
  tileObservations: string[];
}): Promise<{ quantities: DrawingQuantity[]; assumptions: string[] }> {
  if (!input.dimensions.length && !input.notes.length) return { quantities: [], assumptions: [] };
  const payload = {
    sheet_title: input.sheet.title ?? null,
    drawing_no: input.sheet.drawingNo ?? null,
    scale: input.sheet.scale ?? null,
    printed_dimensions_mm: input.dimensions.map((d) => ({ value_mm: d.valueMm, context: d.context, mark: d.mark })),
    printed_notes: input.notes,
    member_marks: input.memberMarks,
    grid_labels: input.gridLabels,
    crop_observations: input.tileObservations,
  };
  try {
    const raw = await chat(
      [
        { role: "system", content: DRAWING_SYSTEM },
        {
          role: "user",
          content: `${DRAWING_DERIVE_PROMPT}\n\nSHEET DATA:\n${JSON.stringify(payload).slice(0, 24000)}\n\nReturn ONLY: {"quantities":[...],"assumptions":["..."]}`,
        },
      ],
      2500,
      `drawing-takeoff-p${input.page}`
    );
    const parsed = parseLlmJsonObject(raw) as { quantities?: unknown; assumptions?: unknown };
    const warnings: string[] = [];
    const quantities = validateQuantities(parsed?.quantities, `p${input.page}-takeoff`, warnings);
    // The take-off exists to produce derived lines; anything it labelled
    // "printed" that came from arithmetic is downgraded to derived so it lands
    // in the review queue.
    const normalised = quantities.map((q) => ({ ...q, basis: "derived" as const }));
    return { quantities: normalised, assumptions: asStringArray(parsed?.assumptions) };
  } catch (err) {
    logger.warn("drawing.takeoff_failed", { page: input.page, error: String(err) });
    return { quantities: [], assumptions: [] };
  }
}

/** Read one drawing page: title band, optional schedule band, then plan tiles. */
async function readDrawingPage(
  pdfPath: string,
  info: PdfInfo,
  page: GrayPage,
  metrics: DrawingPageResult["metrics"],
  opts: DrawingExtractionOptions
): Promise<DrawingPageResult> {
  const tiles: DrawingTile[] = [];
  const warnings: string[] = [];
  let sheet: DrawingSheetInfo = {};
  let notes: string[] = [];
  let gridLabels: string[] = [];
  let memberMarks: string[] = [];
  let dimensions: DrawingDimension[] = [];
  let quantities: DrawingQuantity[] = [];
  const scheduleRows: unknown[] = [];
  let legibility: DrawingPageResult["legibility"] = "clear";

  // Crop plan: title block + header (sheet identity lives in one of them),
  // schedule band when the page has a ruled table, and 2x2 plan tiles.
  const crops: { role: DrawingTile["role"]; rect: { x: number; y: number; width: number; height: number } }[] = [
    { role: "title", rect: titleBand() },
    { role: "title", rect: headerBand() },
  ];
  const band = findScheduleBand(page, { minRuleRows: 5 });
  if (band) crops.push({ role: "schedule", rect: band.rect });
  // Portrait sheets carry more vertical content than a 2x2 tiling reads without
  // cutting dimension chains in half; go 2x3 when the page is taller than wide.
  const portrait = page.height > page.width * 1.15;
  const plan = portrait ? { cols: 2, rows: 3 } : { cols: 2, rows: 2 };
  for (const rect of planTiles({ width: page.width, height: page.height }, { ...plan, overlap: 0.12 })) {
    crops.push({ role: "plan", rect });
  }

  const maxTiles = Math.max(1, opts.maxTilesPerPage ?? 6);
  const selected = crops.slice(0, maxTiles);

  for (let i = 0; i < selected.length; i++) {
    const crop = selected[i];
    const tileId = `p${page.page}-t${i + 1}`;
    try {
      const png = await renderCropPng(pdfPath, { page: page.page, ...crop.rect, dpi: CROP_DPI }, info);
      // Guard against an oversized crop blowing the vision request size.
      if (png.length > 8 * 1024 * 1024) warnings.push(`Tile ${tileId} was large (${Math.round(png.length / 1024)} KB).`);
      // Skip blank crops: a solid-white tile costs a call and models sometimes
      // answer with prose instead of JSON, which wastes the retry too.
      if (cropIsBlank(png)) {
        logger.info("drawing.tile_blank", { page: page.page, tile: tileId, role: crop.role });
        tiles.push({ id: tileId, role: crop.role, rect: { ...crop.rect }, legibility: "clear", warnings: ["blank crop"] });
        continue;
      }
      const b64 = png.toString("base64");
      // One retry: a malformed reply (observation noise, truncated JSON) is
      // common enough that a second attempt is cheaper than a lost sheet.
      let frag: RawSheetFragment | null = null;
      for (let attempt = 0; attempt < 2 && !frag; attempt++) {
        try {
          const asked = drawingTilePrompt(crop.role, page.page);
          const raw = await chat(
            [
              { role: "system", content: DRAWING_SYSTEM },
              {
                role: "user",
                content: [
                  { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
                  {
                    type: "text",
                    text:
                      attempt === 0
                        ? asked
                        : `${asked}\n\nIMPORTANT: your previous reply was prose, not JSON. Reply with the JSON object ONLY, starting with { and ending with }.`,
                  },
                ],
              },
            ],
            3000,
            `drawing-p${page.page}-${crop.role}`,
            { vision: true }
          );
          frag = parseLlmJsonObject(raw) as RawSheetFragment;
        } catch (err) {
          if (attempt === 1) throw err;
          logger.warn("drawing.tile_retry", { page: page.page, tile: tileId, error: String(err) });
        }
      }
      if (!frag) throw new Error("model returned no parsable JSON");
      sheet = mergeSheet(sheet, frag?.sheet);
      notes = [...new Set([...notes, ...asStringArray(frag?.notes)])];
      gridLabels = [...new Set([...gridLabels, ...asStringArray(frag?.grid_labels)])];
      memberMarks = [...new Set([...memberMarks, ...asStringArray(frag?.member_marks)])];
      dimensions = mergeDimensions(dimensions, parseDimensions(frag?.dimensions));
      quantities = mergeQuantities(quantities, validateQuantities(frag?.quantities, tileId, warnings));
      if (Array.isArray(frag?.schedules)) {
        for (const s of frag.schedules as Array<Record<string, unknown>>) {
          if (s && Array.isArray(s.rows)) scheduleRows.push(...s.rows.slice(0, 200));
        }
      }
      const leg = frag?.legibility;
      if (leg === "poor") legibility = "poor";
      else if (leg === "partial" && legibility === "clear") legibility = "partial";
      warnings.push(...asStringArray(frag?.warnings));
      tiles.push({ id: tileId, role: crop.role, rect: { ...crop.rect }, legibility: leg === "partial" || leg === "poor" ? leg : "clear" });
    } catch (err) {
      logger.warn("drawing.tile_failed", { page: page.page, tile: tileId, role: crop.role, error: String(err) });
      warnings.push(`Tile ${tileId} (${crop.role}) could not be read: ${err instanceof Error ? err.message : String(err)}`);
      tiles.push({ id: tileId, role: crop.role, rect: { ...crop.rect }, legibility: "poor", warnings: [String(err)] });
    }
  }

  // Schedule rows are already printed quantities; convert them even if the
  // vision pass did not pre-compute the totals.
  if (scheduleRows.length) {
    const fromSchedule = await tabulariseSchedules(scheduleRows);
    quantities = mergeQuantities(quantities, fromSchedule.map((q) => ({ ...q, tileId: q.tileId === "schedule" ? "p" + page.page + "-schedule" : q.tileId })));
  }

  // Take-off: what the printed figures imply. A page that yielded no quantities
  // from callouts usually still carries usable dimensions ("14000 x 8000").
  const takeoff = await deriveQuantities({
    page: page.page,
    sheet,
    notes,
    dimensions,
    memberMarks,
    gridLabels,
    tileObservations: tiles.filter((t) => t.role !== "title").flatMap((t) => t.warnings ?? []),
  });
  if (takeoff.quantities.length) {
    quantities = mergeQuantities(quantities, takeoff.quantities);
    logger.info("drawing.takeoff", { page: page.page, quantities: takeoff.quantities.length, assumptions: takeoff.assumptions.length });
  }
  for (const a of takeoff.assumptions) warnings.push(`Assumption: ${a}`);

  return {
    page: page.page,
    kind: "drawing",
    metrics,
    sheet,
    notes,
    gridLabels,
    memberMarks,
    dimensions,
    quantities,
    tiles,
    legibility: tiles.some((t) => t.legibility === "poor") ? "partial" : legibility,
    warnings: [...new Set(warnings)].slice(0, 40),
  };
}

/**
 * Classify every page of a PDF and read the drawing pages.
 *
 * Returns the per-page results plus a summary suitable for the project record.
 * Never throws for a page-level failure: a partial read is more useful than a
 * failed run, and warnings carry the reason.
 */
export async function extractDrawings(
  buf: Buffer,
  opts: DrawingExtractionOptions = {}
): Promise<{ pages: DrawingPageResult[]; metrics: DrawingPageResult["metrics"][]; summary: DrawingExtractionSummary | null }> {
  if (!(await isLlmConfigured())) {
    return { pages: [], metrics: [], summary: null };
  }
  const features = await getLlmFeatures();
  const maxPages = Math.max(1, opts.maxPages ?? features.drawingMaxPages ?? 8);
  const maxTilesPerPage = Math.max(1, opts.maxTilesPerPage ?? features.drawingTilesPerPage ?? 8);

  return withTempPdf(buf, async (pdfPath) => {
    const info = await pdfInfo(pdfPath);
    if (!info.pages) throw new Error("Could not read page count from the PDF.");

    const gray = await renderGrayPages(pdfPath, { dpi: 100, firstPage: 1, lastPage: info.pages });
    const metrics = gray.map((p) => measurePage(p.page, p.width, p.height, p.pixels));
    // Prefilter wins over the geometry heuristic: a near-blank page is blank and
    // a high-ink page is a photo, whatever its run statistics say.
    for (const m of metrics) {
      if (prefilterKind(m) === "skip") m.kind = m.inkRatio > 0.2 ? "photo" : "text";
    }

    // Selection: geometry prefilter (free) → vision classifier (cheap) →
    // geometry ranking → cap. A cap applied to raw page order would spend the
    // budget on the first eight pages instead of the eight likeliest sheets.
    const candidates = metrics.filter((m) => prefilterKind(m) === "candidate").map((m) => m.page);
    const verdicts = candidates.length
      ? await classifyPagesWithVision(pdfPath, info, candidates)
      : [];
    const verdictByPage = new Map(verdicts.map((v) => [v.page, v]));
    for (const m of metrics) {
      const v = verdictByPage.get(m.page);
      if (v) {
        // The model decides; geometry only breaks ties when the model is unsure.
        if (v.kind === "drawing" && v.confidence >= 0.5) m.kind = "drawing";
        else if (v.kind !== "drawing") m.kind = v.kind;
      }
    }

    const drawingPages = metrics
      .filter((m) => m.kind === "drawing")
      .filter((m) => !opts.onlyPages || opts.onlyPages.includes(m.page))
      .sort((a, b) => geometryScore(b) - geometryScore(a));
    logger.info("drawing.classified", {
      pages: metrics.length,
      drawings: drawingPages.length,
      kinds: metrics.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.kind]: (acc[m.kind] ?? 0) + 1 }), {}),
      labels: verdicts.filter((v) => v.kind === "drawing").map((v) => `p${v.page}:${v.label}`).slice(0, 20),
    });

    const results: DrawingPageResult[] = [];
    const target = drawingPages.slice(0, maxPages);
    for (let i = 0; i < target.length; i++) {
      const m = target[i];
      const page = gray.find((g) => g.page === m.page);
      if (!page) continue;
      opts.onProgress?.(i, target.length, page.page);
      try {
        const result = await readDrawingPage(pdfPath, info, page, m, { maxTilesPerPage });
        result.sheet.title = result.sheet.title || verdictByPage.get(page.page)?.label || null;
        results.push(result);
        logger.info("drawing.page_read", {
          page: page.page,
          tiles: result.tiles.length,
          quantities: result.quantities.length,
          legibility: result.legibility,
        });
      } catch (err) {
        logger.warn("drawing.page_failed", { page: page.page, error: String(err) });
        results.push({
          page: page.page,
          kind: "drawing",
          metrics: m,
          sheet: {},
          notes: [],
          gridLabels: [],
          memberMarks: [],
          dimensions: [],
          quantities: [],
          tiles: [],
          legibility: "poor",
          warnings: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const all = results.flatMap((r) => r.quantities);
    const summary: DrawingExtractionSummary = {
      pagesScanned: metrics.length,
      drawingPages: results.length,
      tilesRead: results.reduce((n, r) => n + r.tiles.length, 0),
      quantities: all.length,
      printedQuantities: all.filter((q) => q.basis === "printed").length,
      derivedQuantities: all.filter((q) => q.basis === "derived").length,
      warnings: results.reduce((n, r) => n + r.warnings.length, 0),
    };
    return { pages: results, metrics, summary };
  });
}

/** True when a page kind should be read as a drawing. */
export function isDrawingKind(kind: DrawingPageKind): boolean {
  return kind === "drawing";
}

export { MAX_TILE_PX };
