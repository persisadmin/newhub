import { parseBoqLinesWithStats } from "@/lib/services/extraction";

/**
 * Gate 1 — pre-charge document classification.
 *
 * Cheap, rule-based, no LLM: decides what KIND of tender document this is so
 * the pipeline can route it correctly BEFORE any credit is spent. The Kajang
 * lump-sum failure was caused by treating a lump-sum tender (no measured BOQ)
 * as if it had one — this classifier exists to catch that up front.
 */

export type TenderDocType =
  | "measured_boq"      // has a priced/quantified works schedule — happy path
  | "lumpsum"           // lump-sum tender: scope + spec, no priced quantities
  | "schedule_of_rates" // pre-priced schedule; tenderer applies a % adjustment
  | "unreadable";       // too little text / can't tell

export interface TenderClassification {
  type: TenderDocType;
  /** 0–1 rough confidence, surfaced for logging/tuning. */
  confidence: number;
  /** Human-readable explanation shown to the user when relevant. */
  reason: string;
  /** Raw signals, for logging and Gate-2 corroboration. */
  signals: {
    boqRowsFound: number;
    lumpsumKeywordHits: number;
    /** Decisive lump-sum wording (harga pukal, lump sum, jumlah wang pukal…). */
    lumpsumStrongHits: number;
    /** Corroborating wording (ringkasan tawaran, fixed price…). */
    lumpsumWeakHits: number;
    scheduleKeywordHits: number;
    pricedDensity: number; // priced-looking rows / non-empty lines
    textLength: number;
  };
}

/**
 * Lump-sum language.
 *
 * Matched one phrase at a time, and graded: a STRONG phrase is decisive on its
 * own, because in real tenders these appear once — as a heading or a single
 * sentence ("Sebutan harga adalah secara lump sum"). Requiring two hits meant
 * the common case fell through and a lump-sum tender was processed as if it
 * had a measured bill.
 */
const LUMPSUM_STRONG_RE =
  /jumlah\s+wang\s+pukal|wang\s+pukal|harga\s+pukal|jumlah\s+harga\s+(tetap|pukal|kontrak)|\blump[\s-]*sum\b|sebutan\s+harga\s+secara\s+lump/gi;
/** Weaker wording — needs corroboration before it decides anything. */
const LUMPSUM_WEAK_RE = /ringkasan\s+tawaran|ringkasan\s+tender|harga\s+tetap|fixed\s+price|contract\s+sum/gi;
const SCHEDULE_RE =
  /schedule\s+of\s+rates|jadual\s+kadar\s+harga|kadar\s+harga|senarai\s+kadar|percentage\s+increase|peratusan\s+kenaikan|schedule\s+of\s+dayworks/gi;

const MIN_TEXT = 200;

export function classifyTenderDocument(text: string): TenderClassification {
  const textLength = text.length;
  const trimmed = text.trim();

  if (trimmed.length < MIN_TEXT) {
    return {
      type: "unreadable",
      confidence: 0.9,
      reason: "The document has too little extractable text to analyse (it may be scanned images).",
      signals: { boqRowsFound: 0, lumpsumKeywordHits: 0, lumpsumStrongHits: 0, lumpsumWeakHits: 0, scheduleKeywordHits: 0, pricedDensity: 0, textLength },
    };
  }

  // Signal 1: measured-BOQ rows (qty + unit patterns).
  const { items } = parseBoqLinesWithStats(text);
  const boqRowsFound = items.length;

  // Signal 2: keyword families. Strong and weak wording are counted apart so a
  // single decisive phrase can carry the decision on its own.
  const lumpsumStrongHits = (text.match(LUMPSUM_STRONG_RE) ?? []).length;
  const lumpsumWeakHits = (text.match(LUMPSUM_WEAK_RE) ?? []).length;
  const lumpsumKeywordHits = lumpsumStrongHits + lumpsumWeakHits;
  const scheduleKeywordHits = (text.match(SCHEDULE_RE) ?? []).length;

  // Signal 3: priced-content density — priced-looking rows as a share of real lines.
  const nonEmptyLines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).length || 1;
  const pricedDensity = boqRowsFound / nonEmptyLines;

  const signals = { boqRowsFound, lumpsumKeywordHits, lumpsumStrongHits, lumpsumWeakHits, scheduleKeywordHits, pricedDensity, textLength };

  // Decision order matters:
  // 1) A healthy number of measured rows → measured BOQ regardless of keywords
  //    (long measured tenders also contain the word "lump sum" in conditions).
  if (boqRowsFound >= 12) {
    return {
      type: "measured_boq",
      confidence: Math.min(0.95, 0.6 + pricedDensity * 4),
      reason: "A measured bill of quantities was found.",
      signals,
    };
  }

  // 2) Strong lump-sum wording + few measured rows → lump-sum tender.
  //
  // ONE strong phrase is enough. These phrases appear once in real documents
  // (a heading, or "Sebutan harga adalah secara lump sum"); demanding two meant
  // the ordinary case fell through to the measured path and the provisional
  // feature never fired. `.match()` with a /g/ regex counts occurrences, so a
  // heading plus a sentence still counts as more than one.
  if (lumpsumStrongHits >= 1 && boqRowsFound < 12) {
    return {
      type: "lumpsum",
      confidence: Math.min(0.95, 0.6 + lumpsumStrongHits * 0.08 + (12 - Math.min(boqRowsFound, 12)) * 0.02),
      reason:
        "This looks like a lump-sum tender — the works are described by scope and specification, with no measured quantities to price.",
      signals,
    };
  }

  // 2b) Only weak wording — needs a second signal before it decides.
  if (lumpsumWeakHits >= 2 && boqRowsFound < 12) {
    return {
      type: "lumpsum",
      confidence: 0.6,
      reason:
        "This looks like a lump-sum tender — the works are described by scope and specification, with no measured quantities to price.",
      signals,
    };
  }

  // 3) Schedule-of-rates language with few measured rows.
  if (scheduleKeywordHits >= 2) {
    return {
      type: "schedule_of_rates",
      confidence: 0.6,
      reason:
        "This looks like a schedule-of-rates document — rates are pre-listed and the tenderer applies a percentage adjustment.",
      signals,
    };
  }

  // 4) Some measured rows but few, and no strong lump-sum signal — treat as a
  //    (small) measured BOQ and let Gate 2 judge the output.
  if (boqRowsFound >= 4) {
    return {
      type: "measured_boq",
      confidence: 0.5,
      reason: "A small bill of quantities was found.",
      signals,
    };
  }

  // 5) Nothing recognisable.
  return {
    type: "unreadable",
    confidence: 0.6,
    reason:
      "We could not find a bill of quantities or recognise the tender's structure in this document.",
    signals,
  };
}
