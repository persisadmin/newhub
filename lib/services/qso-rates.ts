/**
 * Published Malaysian rate schedules published as IMAGES.
 *
 * quantitysurveyoronline.com.my publishes its rate tables as long PNG images
 * (one per schedule) rather than as text or spreadsheets, so the numbers have
 * to be read with a vision model.
 *
 * This module handles one schedule:
 *   1. fetch the page and find the table image(s),
 *   2. slice the tall image into readable strips,
 *   3. read each strip with the vision model into structured rows,
 *   4. stitch the rows back together, de-duplicating the overlap between
 *      strips.
 *
 * The strips overlap deliberately: a row that straddles a cut is read twice,
 * and the merge keeps the first sighting and drops the duplicate. Losing a
 * row at a seam is far worse than reading one twice.
 */

import { logger } from "@/lib/logger";
import { chat } from "@/lib/services/llm/providers";
import { parseLlmJsonObject } from "@/lib/services/llm/parse-json";
import { decodePng, cropBand, isBlankBand } from "@/lib/services/png-slice";

/** One schedule to read. */
export interface ScheduleSpec {
  /** Stable id used as the price source reference, e.g. "materials". */
  key: string;
  /** Human label for the admin, e.g. "Materials Prices". */
  label: string;
  /** The page the schedule lives on. */
  url: string;
  /**
   * Which column the RATE is in. "materials" tables carry a rate per unit;
   * "labour" tables carry a rate range (min–max).
   */
  kind: "materials" | "labour" | "all-in" | "preliminaries" | "plant";
}

export const SCHEDULES: ScheduleSpec[] = [
  { key: "preliminaries", label: "Preliminaries Rates", url: "http://quantitysurveyoronline.com.my/preliminaries-rates.html", kind: "preliminaries" },
  { key: "labour", label: "Labour Rates", url: "http://quantitysurveyoronline.com.my/labour-rates.html", kind: "labour" },
  { key: "plant", label: "Plant & Equipment Rates", url: "http://quantitysurveyoronline.com.my/plant--equipment-rates.html", kind: "plant" },
  { key: "all-in-architecture", label: "All-in Rates (Architecture)", url: "http://quantitysurveyoronline.com.my/all-in-rates-architecture.html", kind: "all-in" },
  { key: "all-in-structure", label: "All-in Rates (Structure)", url: "http://quantitysurveyoronline.com.my/all-in-rates-structure.html", kind: "all-in" },
  { key: "materials", label: "Materials Prices", url: "http://quantitysurveyoronline.com.my/materials-prices.html", kind: "materials" },
];

/** A row read from a schedule image. */
export interface ExtractedRow {
  /** The S/N from the table, when the schedule has one. */
  itemNo?: string | null;
  /** The item description. */
  description: string;
  /** The rate as printed (may be a range). */
  rateText?: string | null;
  /** The numeric rate: the low end of a range, or the single value. */
  price?: number | null;
  /** The high end of a range, when the rate is a min–max. */
  priceMax?: number | null;
  /** The unit the rate is per. */
  unit?: string | null;
  /** The section heading the row sat under, e.g. "(A) STEEL BAR (REBAR)". */
  section?: string | null;
  /** The REMARKS column, when the schedule has one. */
  remarks?: string | null;
}

export interface ReadResult {
  spec: ScheduleSpec;
  imageUrl: string;
  rows: ExtractedRow[];
  /** Per-strip diagnostics. */
  strips: { index: number; top: number; height: number; rows: number; error?: string }[];
}

/**
 * Strip height in SOURCE pixels.
 *
 * The schedules are ~700 px wide with small text, so a strip is upscaled 2x
 * before it reaches the model. 700 source pixels become 1400 upscaled — about
 * 20-25 table rows, which the model reads accurately in one call.
 */
const STRIP_HEIGHT = 700;
/** Overlap between strips so a row on a seam is read twice, not lost. */
const STRIP_OVERLAP = 140;
/** Skip a strip whose pixels are (almost) entirely white. */
const BLANK_THRESHOLD = 0.995;

const SYSTEM_PROMPT = `You read rate tables that are published as scanned images of Malaysian construction schedules.

You will be given one horizontal strip of a long table image. Return ONLY a JSON object:
{
  "rows": [
    {
      "itemNo": "1",
      "description": "Tensile steel bar, T10, T40 diameter",
      "rateText": "RM2,280.00",
      "price": 2280,
      "priceMax": null,
      "unit": "Tonne",
      "section": "(A) STEEL BAR (REBAR)",
      "remarks": "RM2.28/kg"
    }
  ]
}

Rules:
- "description" is the full item text. Join a description that wraps onto a second line into one string.
- A row whose description starts with "Ditto" INHERITS the item above it: write the full description as
  "Parent description — Ditto; <the differing part>". Never leave a description starting with "Ditto".
- A sub-row (S/N like "3a" or "3b", or a line under a numbered item) gets the parent description
  PLUS its own detail, and its own S/N.
- "rateText" is the rate exactly as printed, including any "RM" prefix and thousands separators.
- "price" is the numeric rate in ringgit. If the rate is a range like "RM80.00 - RM100.00", put the LOW value in
  "price" and the HIGH value in "priceMax". If it is a single value, "priceMax" is null.
- A rate printed as TWO rates separated by a slash ("RM550.00 / RM8,300.00") is NOT a range: it is a day rate and a
  month rate. Put the FIRST rate in "price", leave "priceMax" null, and put the FIRST unit in "unit".
- "unit" is the unit the rate is per (Tonne, M2, M3, Day, Month, Set, No, etc). Use the printed unit, not the
  description. For a dual rate, use the unit that goes with the first rate.
- "section" is the bracketed section heading the row sits under, e.g. "(A) STEEL BAR (REBAR)". Use null for a row with no section.
- "itemNo" is the S/N exactly as printed, or null if the schedule has no S/N column.
- "remarks" is the REMARKS column if the schedule has one, otherwise null.
- Transcribe ONLY rows that are actually visible in this strip. Do not invent or complete rows.
- If the strip contains no data rows, return {"rows": []}.`;

async function readStrip(
  png: Buffer,
  top: number,
  height: number,
  spec: ScheduleSpec,
  index: number
): Promise<Array<Record<string, unknown>>> {
  const text = await chat(
    [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:image/png;base64,${png.toString("base64")}` } },
          {
            type: "text",
            text:
              `Read every rate-table row visible in this strip (strip ${index + 1} of a long "${spec.label}" table). ` +
              `Return only the JSON object.`,
          },
        ],
      },
    ],
    8000,
    `qso-${spec.key}-strip${index}`,
    { vision: true }
  );
  const parsed = parseLlmJsonObject(text) as { rows?: unknown };
  const rows = Array.isArray(parsed?.rows) ? parsed.rows : [];
  // The raw rows are returned; parsePublishedRateRows does the normalising,
  // the cross-strip merging and the description repairs in one place.
  return rows.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object");
}

/** Coerce one raw row from the model into a clean row. */
function normaliseRow(raw: Record<string, unknown>): ExtractedRow {
  const str = (v: unknown): string | null => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s.length ? s : null;
  };
  const num = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    const s = String(v ?? "").replace(/[^0-9.\-]/g, "");
    if (!s) return null;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  };
  const price = num(raw.price);
  let priceMax = num(raw.priceMax);
  const rateText = str(raw.rateText);
  const unitText = str(raw.unit);

  /*
   * Two different rate shapes share the same column:
   *
   *   "RM80.00 - RM100.00"    a RANGE    (one unit, a min and a max)
   *   "RM550.00 / RM8,300.00" TWO RATES  (one per unit: day rate / month rate)
   *
   * The plant schedule uses the second form. Treating it as a range would
   * store the midpoint (RM4,425) as the price of a day rate — badly wrong. So
   * the separator decides: a slash means two rates for two units, and only the
   * first (the shorter period) is kept, with its own unit.
   */
  const isDualRate = rateText
    ? rateText.includes("/") && !/\s[-–—]\s/.test(rateText)
    : false;
  if (isDualRate) {
    priceMax = null;
  }

  // Keep the unit that goes with the rate we kept.
  let unit = unitText;
  if (isDualRate && unitText && unitText.includes("/")) {
    unit = unitText.split("/")[0].trim();
  }
  // "Hour per Guard" -> "Hour": the qualifier is context, not a unit.
  if (unit) {
    const per = unit.split(/\s+per\s+/i)[0].trim();
    unit = per || unit;
  }
  // "No (Rental)" / "No (Purchase)" / "Day (8 hours)" -> "No" / "Day": the
  // parenthetical is a qualifier, not part of the unit.
  if (unit) {
    unit = unit.replace(/\s*\(.*$/, "").trim() || unit;
  }

  return {
    itemNo: str(raw.itemNo),
    description: str(raw.description) ?? "",
    rateText,
    price,
    // A "max" that is not above the min is a mis-read, not a range.
    priceMax: priceMax != null && price != null && priceMax > price ? priceMax : null,
    unit,
    section: str(raw.section),
    remarks: str(raw.remarks),
  };
}

/* removed: sharp's isBlankStrip, replaced by the pure-JS isBlankBand below */

/**
 * Repair "Ditto" rows.
 *
 * These tables use "Ditto" to mean "the row above, with this difference". A
 * benchmark needs a self-contained description, so a Ditto row inherits the
 * previous row's description. The prompt asks for this, but the model does not
 * always comply — so it is also done here, where it is deterministic.
 */
function repairDitto(rows: ExtractedRow[]): ExtractedRow[] {
  const out: ExtractedRow[] = [];
  let previous: ExtractedRow | null = null;
  for (const row of rows) {
    const desc = row.description.replace(/\s+/g, " ").trim();
    if (/^ditto\b/i.test(desc) && previous) {
      const parent = previous.description.replace(/\s+/g, " ").trim();
      // Keep the parent's leading label but replace a repeated "Ditto" tail.
      const detail = desc.replace(/^ditto\b[\s;,.:-]*/i, "").trim();
      row.description = detail ? `${parent} — ${detail}` : parent;
    }
    if (row.description.trim()) out.push(row);
    previous = row.description.trim() ? row : previous;
  }
  return out;
}

/**
 * Repair sub-rows that lost their parent.
 *
 * A numbered item sometimes introduces sub-lines ("Overall size : 1000 x
 * 2100mm wide"). Those sub-lines belong to the item above them, and a
 * benchmark needs a self-contained description — so a sub-line inherits the
 * parent item's text.
 *
 * A sub-line is recognised two ways: it starts with a known continuation
 * marker ("Overall size", "Size", etc.), or the item above it ends with a
 * colon — the print convention that introduces sub-lines.
 */
const SUB_ROW_MARKERS = /^(overall\s+size|size|dimension|weight|thickness)\b/i;

function repairSubRows(rows: ExtractedRow[]): ExtractedRow[] {
  const out: ExtractedRow[] = [];
  for (const row of rows) {
    const desc = row.description.replace(/\s+/g, " ").trim();
    const previous = out.length ? out[out.length - 1] : null;
    if (previous) {
      const parentDesc = previous.description.replace(/\s+/g, " ").trim();
      // The parent introduces sub-lines with a trailing colon, or the row
      // itself starts with a known sub-line marker.
      const parentIntroduces = /[:\-]$/.test(parentDesc) || /\bbelow\b/i.test(parentDesc);
      if (SUB_ROW_MARKERS.test(desc) || (parentIntroduces && /^[a-z]/.test(desc) && desc.length < 70)) {
        row.description = `${parentDesc} — ${desc}`;
      }
    }
    out.push(row);
  }
  return out;
}

/**
 * Make the natural key unique.
 *
 * Sub-rows share the parent item number ("3", "3a", "3b" may all be read as
 * "3"), so the S/N alone does not identify a row. The description does.
 */
function withUniqueKeys(rows: ExtractedRow[]): ExtractedRow[] {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const base = row.itemNo?.trim() ?? "";
    const key = `${base}|${row.description.replace(/\s+/g, " ").trim().toLowerCase()}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n > 0) {
      // Keep the first row's S/N and disambiguate the rest.
      row.itemNo = base ? `${base}.${n + 1}` : `${row.description.slice(0, 20)}#${n + 1}`;
    }
  }
  return rows;
}

/**
 * Merge the rows read from overlapping strips.
 *
 * A row on a seam is read twice. The two sightings have the same description
 * (modulo whitespace) and the same rate, so they are the same row: keep the
 * first, drop the later one.
 */
function mergeRows(all: ExtractedRow[]): ExtractedRow[] {
  const seen = new Set<string>();
  const out: ExtractedRow[] = [];
  for (const r of all) {
    const desc = r.description.replace(/\s+/g, " ").trim().toLowerCase();
    if (!desc) continue;
    const key = `${desc}|${r.rateText ?? ""}|${r.unit ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return withUniqueKeys(repairSubRows(repairDitto(out)));
}

/**
 * The full row pipeline: normalise, drop the unusable, merge the overlaps,
 * repair the inherited descriptions and make the natural key unique.
 *
 * Exported so the rules can be asserted (scripts/check-qso-rates.ts) without
 * a network call or a vision model.
 */
export function parsePublishedRateRows(raw: Array<Record<string, unknown>>): ExtractedRow[] {
  const rows = raw.map((r) => normaliseRow(r));
  // A row with no rate cannot be priced — drop it.
  const priced = rows.filter((r) => r.price != null && r.price > 0 && r.description.trim());
  return mergeRows(priced);
}

/** Find the table image(s) on a schedule page. */
export function findScheduleImages(html: string, baseUrl: string): string[] {
  const srcs = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  return srcs
    // Skip the site's chrome: the WhatsApp share button and ad banners.
    .filter((s) => !/whatsapp|adv-|logo|icon/i.test(s))
    .map((s) => (s.startsWith("http") ? s : new URL(s, baseUrl).toString()));
}

/** Read one schedule image into rows. */
export async function readScheduleImage(spec: ScheduleSpec, imageUrl: string): Promise<ReadResult> {
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${imageUrl}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const img = decodePng(buf);
  const width = img.width;
  const height = img.height;
  if (!width || !height) throw new Error("Could not read the image dimensions");

  const strips: ReadResult["strips"] = [];
  const rawRows: Array<Record<string, unknown>> = [];

  // Scale up: the source images are narrow (655–775 px) and the text is small.
  // A 2x upscale makes the digits far more legible to the vision model.
  const SCALE = 2;

  // Work in SOURCE pixels for the loop; cropBand does the upscale.
  const step = STRIP_HEIGHT - STRIP_OVERLAP;
  let index = 0;
  for (let top = 0; top < height; top += step) {
    const h = Math.min(STRIP_HEIGHT, height - top);
    if (h < 200) break;
    // Skip blank bands for free — a vision call on white space is waste.
    if (isBlankBand(img, top, h)) {
      index += 1;
      continue;
    }
    const png = cropBand(img, top, h, SCALE);

    try {
      const rows = await readStrip(png, top, h, spec, index);
      rawRows.push(...rows);
      strips.push({ index, top, height: h, rows: rows.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn("qso.strip_failed", { schedule: spec.key, index, error: message.slice(0, 200) });
      strips.push({ index, top, height: h, rows: 0, error: message.slice(0, 200) });
    }
    index += 1;
  }

  return { spec, imageUrl, rows: parsePublishedRateRows(rawRows), strips };
}

/** Fetch a schedule page and read every table image on it. */
export async function readSchedule(spec: ScheduleSpec): Promise<ReadResult[]> {
  const res = await fetch(spec.url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${spec.url}`);
  const html = await res.text();
  const images = findScheduleImages(html, spec.url);
  if (!images.length) throw new Error(`No table image found on ${spec.url}`);
  const out: ReadResult[] = [];
  for (const img of images) {
    try {
      out.push(await readScheduleImage(spec, img));
    } catch (err) {
      logger.warn("qso.image_failed", { schedule: spec.key, image: img, error: String(err).slice(0, 200) });
    }
  }
  return out;
}
