import { normaliseDescription, normaliseUnit, classify } from "@/lib/domain/pricing/normalise";

export interface TenderInfo {
  title?: string;
  tenderNumber?: string;
  agency?: string;
  category?: string;
  closingDate?: Date;
}

export interface ParsedBoqLine {
  itemNo: string;
  description: string;
  quantity: number | null;
  unit: string | null;
  /** Trade/section heading the item belongs to (from LLM extraction). */
  section?: string;
  /**
   * Why this quantity is what it is — the assumption behind a derived quantity
   * and the crew/plant it implies.
   *
   * This is only populated on the lump-sum path, where the model is explicitly
   * asked for it. It is the reasoning a QS needs to judge whether an estimated
   * quantity is plausible, so it must survive to storage rather than being
   * generated and dropped.
   */
  notes?: string | null;
}

export interface ExtractedText {
  text: string;
  pageCount?: number;
}

/** Extract text from a document buffer by content type / extension. */
export async function extractText(buf: Buffer, contentType: string, filename: string): Promise<ExtractedText> {
  const name = filename.toLowerCase();
  if (contentType === "application/pdf" || name.endsWith(".pdf")) {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: new Uint8Array(buf) });
    const result = await parser.getText();
    await parser.destroy();
    return { text: result.text, pageCount: result.total ?? undefined };
  }
  if (
    contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer: buf });
    return { text: result.value };
  }
  return { text: buf.toString("utf-8") };
}

/** Rule-based tender metadata extraction for Malaysian tender documents. */
export function extractTenderInfo(text: string): TenderInfo {
  const info: TenderInfo = {};
  const head = text.slice(0, 20000);

  const noMatch =
    head.match(/(?:tender|quotation|sebutharga|petenderan?)\s*(?:no|nombor|bil|rUJUKAN|ref)\s*[.:]?\s*([A-Z0-9/().-]{5,})/i) ||
    head.match(/\bno\.?\s*rujukan\s*[.:]?\s*([A-Z0-9/().-]{5,})/i);
  if (noMatch) info.tenderNumber = noMatch[1].trim();

  const agencyMatch =
    head.match(/(?:jabatan|kementerian|majlis|lembaga|universiti|perbadanan|jkr|cidb)[a-z\s&',.-]{0,80}/i) ||
    head.match(/(?:kementerian|jabatan|majlis perbandaran|majlis bandaraya|majlis daerah)\s+[a-z\s&',.-]{2,80}/i);
  if (agencyMatch) info.agency = agencyMatch[0].replace(/\s+/g, " ").trim().slice(0, 120);

  const catMatch = head.match(/kategori\s*[.:]?\s*([A-Z][A-Za-z0-9 ,/&-]{2,60})/i);
  if (catMatch) info.category = catMatch[1].trim();

  const titleLines = head
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 15 && l.length <= 200)
    .filter((l) => /tender|sebutharga|cadangan|kerja|pembinaan|membekal/i.test(l))
    .filter((l) => !/no\.?\s*(tender|rujukan)/i.test(l));
  if (titleLines.length) info.title = titleLines[0];

  const dateMatch =
    head.match(/(?:tarikh tutup|closing date|tarikh akhir)\s*[.:]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i) ||
    head.match(/(?:tarikh tutup|closing date)\s*[.:]?\s*(\d{1,2}\s+(?:januari|februari|mac|april|mei|jun|julai|ogos|september|oktober|november|disember)\s+\d{4})/i);
  if (dateMatch) {
    const d = new Date(dateMatch[1]);
    if (!isNaN(d.getTime())) info.closingDate = d;
  }

  return info;
}

const UNIT_TOKENS =
  "kg|g|tonne|ton|t|bag|btg|batang|biji|m2|m3|mm|cm|m|sqm|cum|m²|m³|mtr|litre|litres|liter|l|no|nos|nr|unit|units|each|pc|pcs|set|sets|lot|sum|item|day|days|hr|hour|hours|pair|roll|gulung|sheet|keping|length|ls|bidang";

// Item number: A.1 | B1.1 | (1) | 2.3.1 | 4 — made optional in the line patterns below.
const ITEM_NO = "(\\(?[A-Za-z]?[\\.\\-]?\\d+(?:[\\.\\-/]\\d+){0,3}\\)?)";
const ITEM_PREFIX = `(?:\\s*${ITEM_NO}[\\).\\-/]?[\\t ]+)?`;

// Layout 1: BIL desc ...  QTY  UNIT        (common in commercial BOQs)
const RE_QTY_UNIT = new RegExp(
  `^${ITEM_PREFIX}\\s*(.{6,300}?)[\\t ]{2,}([\\d,]+(?:\\.\\d+)?)[\\t ]+\\(?(${UNIT_TOKENS})\\)?[\\.\\s]*$`,
  "i"
);
// Layout 2: BIL desc ...  UNIT  QTY
const RE_UNIT_QTY = new RegExp(
  `^${ITEM_PREFIX}\\s*(.{6,300}?)[\\t ]+\\(?(${UNIT_TOKENS})\\)?[\\t ]+([\\d,]+(?:\\.\\d+)?)[\\.\\s]*$`,
  "i"
);
// Layout 3 (JKR inden): desc ... Bhg Bil RATE QTY AMOUNT — e.g. "Mata lampu ... I B1 113.00 10 1130.00"
const RE_JKR_INDEN = new RegExp(
  `^${ITEM_PREFIX}\\s*(.{6,300}?)[\\t ]+([IVX]{1,4})[\\t ]+([A-Za-z]\\d+(?:\\.\\d+)?)[\\t ]+([\\d,]+\\.\\d{2})[\\t ]+([\\d,]+(?:\\.\\d+)?)[\\t ]+[\\d,]+\\.\\d{2}[\\.\\s]*$`,
  "i"
);

export interface BoqParseStats {
  linesScanned: number;
  matches: { layout1: number; layout2: number; layout3: number };
}

/** Parse BOQ-style line items: item number, description, quantity, unit. */
export function parseBoqLines(text: string): ParsedBoqLine[] {
  return parseBoqLinesWithStats(text).items;
}

/**
 * Split a transcribed markdown table row into its cells.
 *
 * A scanned schedule transcribed by a vision model comes back as a markdown
 * table — every row is `| a. | Papan tanda keselamatan. | Pukal | | | |`. The
 * plain-text layouts above cannot match that, because the row starts and ends
 * with a pipe and the quantity column is often empty (a contractor fills the
 * quantities in, so a tender document's schedule has item, unit and BLANK
 * quantity).
 *
 * Returns null when the line is not a table row.
 */
function splitTableRow(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith("|")) return null;
  // A separator row (| :--- | :--- |) is not data.
  if (/^\|[\s:|-]+\|$/.test(t)) return null;
  const cells = t
    .slice(1, t.endsWith("|") ? -1 : undefined)
    .split("|")
    .map((c) =>
      c
        // Drop markdown emphasis and inline markup the model adds.
        .replace(/\*\*/g, "")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/\s+/g, " ")
        .trim()
    );
  return cells.length >= 3 ? cells : null;
}

/**
 * Pull a BOQ line out of a markdown table row.
 *
 * Handles the two shapes these documents use:
 *   BIL | PERKARA | UNIT | KUANTITI | HARGA (RM) | JUMLAH (RM)
 *   BIL | PERKARA | KUANTITI | UNIT | HARGA (RM) | JUMLAH (RM)
 *
 * The quantity is often blank — the tenderer fills it in — so the row is still
 * a work item, with a null quantity. That is what makes these documents
 * lump-sum: the works are listed, the quantities are not.
 */
function fromTableRow(cells: string[]): ParsedBoqLine | null {
  const first = cells[0] ?? "";
  const desc = cells[1] ?? "";
  if (!desc || desc.length < 4) return null;
  if (/^(jumlah|total|amount|sub-?total|ringkasan)/i.test(desc)) return null;
  // The header row of a schedule ("BIL | PERKARA | UNIT | KUANTITI ...") is
  // not a work item — its "description" is a column label.
  if (/^(bil|perkara|item|description|unit|kuantiti|harga|jumlah|butir)$/i.test(desc)) return null;

  const rest = cells.slice(2);
  let quantity: number | null = null;
  let unit: string | null = null;

  for (const cell of rest) {
    if (!cell) continue;
    if (/^(jumlah|total|amount|ringkasan)/i.test(cell)) continue;

    // A cell may be "12 m²" (quantity and unit in one cell) or just "12".
    const num = parseFloat(cell.replace(/,/g, ""));
    if (!isNaN(num) && /[\d]/.test(cell)) {
      if (quantity === null) quantity = num;
      // The unit sometimes rides along in the same cell as the quantity.
      const trailing = cell.replace(/^[\d,.\s]+/, "").trim();
      if (!unit && trailing && trailing.length <= 12) unit = trailing.toLowerCase();
      continue;
    }

    // A non-numeric, non-empty cell in the leading columns is the unit. A
    // scanned schedule often repeats the unit across several headings, so
    // only the first distinct one is kept, and any repeat is discarded rather
    // than appended.
    if (!unit && cell.length <= 12 && !/^rm[\d,.]*$/i.test(cell)) unit = cell.toLowerCase();
  }

  // A row with neither a quantity nor a unit is a heading, not a work item.
  if (quantity === null && unit === null) return null;

  const itemNo = /^[A-Za-z]?\d*\.?$/.test(first) && first.length > 0 ? first.replace(/\.$/, "") : "";
  return {
    itemNo: itemNo || "",
    description: desc,
    quantity,
    unit,
  };
}

export function parseBoqLinesWithStats(text: string): { items: ParsedBoqLine[]; stats: BoqParseStats } {
  const lines = text.replace(/\t/g, "  ").split(/\r?\n/);
  const items: ParsedBoqLine[] = [];
  const stats: BoqParseStats = { linesScanned: lines.length, matches: { layout1: 0, layout2: 0, layout3: 0 } };

  let seq = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length < 12) continue;

    // Layout 0: a markdown table row — the shape a scanned schedule takes.
    const cells = splitTableRow(line);
    if (cells) {
      const row = fromTableRow(cells);
      if (row) {
        seq += 1;
        items.push({ ...row, itemNo: row.itemNo || String(seq) });
        stats.matches.layout1 += 1;
        continue;
      }
    }

    // Layout 3: JKR inden — quantity after the unit rate.
    let m = line.match(RE_JKR_INDEN);
    if (m) {
      // groups: 1=itemNo 2=desc 3=Bhg 4=Bil 5=rate 6=qty (7=amount)
      const qty = parseFloat(m[6].replace(/,/g, ""));
      const rate = parseFloat(m[5].replace(/,/g, ""));
      if (!isNaN(qty) && qty > 0 && qty <= 1e9 && !isNaN(rate)) {
        const desc = m[2].replace(/\s+/g, " ").trim();
        if (!/^(total|jumlah|amount|sub-?total)/i.test(desc)) {
          seq += 1;
          items.push({
            itemNo: `${m[3]} ${m[4]}`,
            description: `${desc} (Kadar JKKE RM${rate.toFixed(2)})`,
            quantity: qty,
            unit: "lot",
          });
          stats.matches.layout3 += 1;
          continue;
        }
      }
    }

    // Layout 1: qty then unit — groups: 1=itemNo 2=desc 3=qty 4=unit
    m = line.match(RE_QTY_UNIT);
    if (m) {
      const qty = parseFloat(m[3].replace(/,/g, ""));
      if (!isNaN(qty) && qty > 0 && qty <= 1e9) {
        const desc = m[2].replace(/\s+/g, " ").trim();
        if (!/^(total|jumlah|amount|sub-?total)/i.test(desc)) {
          seq += 1;
          items.push({ itemNo: m[1] ?? String(seq), description: desc, quantity: qty, unit: m[4].toLowerCase() });
          stats.matches.layout1 += 1;
          continue;
        }
      }
    }

    // Layout 2: unit then qty — groups: 1=itemNo 2=desc 3=unit 4=qty
    m = line.match(RE_UNIT_QTY);
    if (m) {
      const qty = parseFloat(m[4].replace(/,/g, ""));
      if (!isNaN(qty) && qty > 0 && qty <= 1e9) {
        const desc = m[2].replace(/\s+/g, " ").trim();
        if (!/^(total|jumlah|amount|sub-?total)/i.test(desc)) {
          seq += 1;
          items.push({ itemNo: m[1] ?? String(seq), description: desc, quantity: qty, unit: m[3].toLowerCase() });
          stats.matches.layout2 += 1;
        }
      }
    }
  }
  return { items, stats };
}

export interface NormalisedItem {
  itemNo: string;
  description: string;
  normalisedDescription: string;
  category: "material" | "process" | "labour" | "other";
  quantity: number | null;
  unit: string | null;
  normalisedUnit: string | null;
  section?: string;
  /**
   * Assumption behind the quantity (derived/lump-sum lines only) — the crew,
   * plant and reasoning the quantity rests on.
   */
  notes?: string;
  /** Where the line came from; absent means prose BOQ extraction. */
  source?: "text" | "drawing";
  /** Provenance for a drawing take-off line (page, sheet, tile, arithmetic). */
  drawingRef?: {
    page: number;
    drawingNo?: string | null;
    sheetTitle?: string | null;
    tileId?: string | null;
    basis: "printed" | "derived";
    derivation?: string | null;
    mark?: string | null;
  };
}

export function normaliseItem(line: ParsedBoqLine): NormalisedItem {
  const nd = normaliseDescription(line.description);
  // Drawing-sourced lines carry provenance; keep it so the review UI can show
  // which sheet and crop justify the quantity.
  const extra = line as ParsedBoqLine & Partial<Pick<NormalisedItem, "source" | "drawingRef">>;
  return {
    itemNo: line.itemNo,
    description: line.description,
    normalisedDescription: nd,
    category: classify(nd),
    quantity: line.quantity,
    unit: line.unit,
    normalisedUnit: normaliseUnit(line.unit),
    ...(line.section ? { section: line.section } : {}),
    ...(line.notes ? { notes: line.notes } : {}),
    ...(extra.source ? { source: extra.source } : {}),
    ...(extra.drawingRef ? { drawingRef: extra.drawingRef } : {}),
  };
}
