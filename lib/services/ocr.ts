import { chat, isLlmConfigured, getLlmFeatures } from "@/lib/services/llm/kimi";
import { OCR_TRANSCRIBE_PROMPT, OCR_CLASSIFY_PROMPT, looksLikeChatInstruction } from "@/lib/services/llm/prompts";
import { logger } from "@/lib/logger";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import os from "os";
import path from "path";

const execFileAsync = promisify(execFile);

/**
 * Detect scanned/image-only PDFs: little extractable text per page.
 * Mirrors the legacy system's avg < 100 chars/page heuristic.
 */
export function looksScanned(text: string, pageCount: number): boolean {
  const pages = Math.max(pageCount, 1);
  return text.trim().length / pages < 100;
}

/**
 * OCR a scanned PDF using the vision model. Pages are rendered to PNG with
 * poppler's pdftoppm (no native Node dependencies) and transcribed by the
 * model.
 *
 * A first pass reads the front of the document, which is where the cover,
 * instructions, terms and scope live. When the page budget does not reach the
 * end of the document, a SECOND pass reads the pages that were never seen but
 * that look like they hold a schedule — because in Malaysian tender documents
 * the quantity schedule (SENARAI KUANTITI) routinely sits past the budget, and
 * reading front-to-back alone means never seeing it.
 */

/** Long-edge pixel target for OCR renders. ~1568px keeps vision OCR sharp. */
const TARGET_LONG_EDGE_PX = 1568;
const MIN_DPI = 72;
const MAX_DPI = 200;

/** First-page dimensions in inches, via poppler's pdfinfo. Falls back to A4. */
async function pageSizeInches(pdfPath: string): Promise<{ wIn: number; hIn: number }> {
  try {
    const { stdout } = await execFileAsync("pdfinfo", [pdfPath], { maxBuffer: 1024 * 1024 });
    // "Page size:      595.28 x 841.89 pts (A4)"
    const m = stdout.match(/Page size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/i);
    if (m) return { wIn: parseFloat(m[1]) / 72, hIn: parseFloat(m[2]) / 72 };
  } catch (err) {
    logger.warn("ocr.pdfinfo_failed", { error: String(err) });
  }
  return { wIn: 8.27, hIn: 11.69 };
}

function dpiFor({ wIn, hIn }: { wIn: number; hIn: number }): number {
  const longIn = Math.max(wIn, hIn);
  if (longIn <= 0) return 150;
  const dpi = Math.round(TARGET_LONG_EDGE_PX / longIn);
  return Math.min(MAX_DPI, Math.max(MIN_DPI, dpi));
}

/**
 * The outcome of an OCR pass.
 *
 * `coveredPages` matters as much as the text: a run that stopped at the page
 * budget has NOT seen the whole document, and saying so is the difference
 * between "this document has no schedule" and "we never looked".
 */
export interface OcrResult {
  text: string;
  /** Pages actually transcribed. */
  coveredPages: number;
  /** Total pages in the document. */
  totalPages: number;
  /** True when the page budget stopped the run before the end. */
  truncated: boolean;
  /**
   * Pages that look like they hold a works schedule / bill of quantities.
   *
   * Malaysian tender documents put the quantity schedule late (SENARAI KUANTITI
   * is routinely past the OCR budget), so the schedule is found by looking for
   * it rather than by reading front to back.
   */
  schedulePages: number[];
  /** Pages that failed to transcribe. */
  failedPages: number[];
}

export async function ocrPdf(buf: Buffer): Promise<OcrResult> {
  const empty: OcrResult = {
    text: "",
    coveredPages: 0,
    totalPages: 0,
    truncated: false,
    schedulePages: [],
    failedPages: [],
  };
  if (!(await isLlmConfigured())) return empty;
  const maxPages = (await getLlmFeatures()).ocrMaxPages;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "persis-ocr-"));
  const pdfPath = path.join(tmpDir, "doc.pdf");
  const prefix = path.join(tmpDir, "page");
  try {
    await fs.writeFile(pdfPath, buf);

    const totalPages = await pdfPageCount(pdfPath);
    const dpi = dpiFor(await pageSizeInches(pdfPath));
    // pdftoppm writes <prefix>-<n>.png (zero-padded). Render up to maxPages.
    await execFileAsync("pdftoppm", ["-png", "-r", String(dpi), "-l", String(maxPages), pdfPath, prefix], {
      maxBuffer: 16 * 1024 * 1024,
    });

    const files = (await fs.readdir(tmpDir))
      .filter((f) => f.startsWith("page-") && f.endsWith(".png"))
      .sort();

    const allText: string[] = [];
    const failedPages: number[] = [];
    const schedulePages: number[] = [];
    for (let i = 0; i < files.length; i++) {
      const img = await fs.readFile(path.join(tmpDir, files[i]));
      const b64 = img.toString("base64");
      try {
        const text = await chat(
          [
            {
              role: "user",
              content: [
                { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
                { type: "text", text: OCR_TRANSCRIBE_PROMPT },
              ],
            },
          ],
          4000,
          `ocr-page${i + 1}`,
          { vision: true }
        );
        if (text && !looksLikeChatInstruction(text)) {
          allText.push(`[PAGE ${i + 1}]\n${text}`);
          if (looksLikeSchedulePage(text)) schedulePages.push(i + 1);
        } else if (text) {
          // The model replied with a chat instruction, not a transcription.
          // Keeping it would put "please re-upload the page" into the tender's
          // content and, from there, into the document title.
          failedPages.push(i + 1);
          logger.warn("ocr.page_not_a_transcription", { page: i + 1 });
        }
      } catch (err) {
        failedPages.push(i + 1);
        logger.warn("ocr.page_failed", { page: i + 1, error: String(err) });
      }
    }

    const truncated = totalPages > files.length;
    let coveredPages = files.length;

    // Second pass — the pages the budget never reached.
    //
    // Reading front-to-back is the wrong order for a tender document: the
    // quantity schedule usually sits at the back, so a budget-limited first
    // pass can read an entire document without ever seeing a single line item.
    // These pages are rendered and classified cheaply, and only the ones that
    // look like a schedule are transcribed properly.
    if (truncated) {
      const extra = await ocrTailForSchedules({
        pdfPath,
        tmpDir,
        dpi,
        fromPage: coveredPages + 1,
        totalPages,
        maxPages,
      });
      allText.push(...extra.text);
      schedulePages.push(...extra.schedulePages);
      coveredPages += extra.covered;
      failedPages.push(...extra.failedPages);
    }

    const result = allText.join("\n\n");
    // `truncated` now means "the first pass stopped early", not "the document
    // was not fully covered" — after the tail pass every page has been seen,
    // at least by the classifier. What matters to the caller is whether a
    // schedule was actually transcribed.
    logger.info("ocr.complete", {
      pages: coveredPages,
      totalPages,
      truncated,
      schedulePages,
      failedPages: failedPages.length,
      chars: result.length,
      dpi,
    });
    return {
      text: result,
      coveredPages,
      totalPages,
      truncated,
      schedulePages,
      failedPages,
    };
  } catch (err) {
    logger.error("ocr.failed", { error: String(err) });
    return empty;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Read the pages the first pass never reached, looking for a works schedule.
 *
 * Every remaining page is rendered and screened with a cheap classifier call
 * (short output), and only the pages that look like a schedule get a full
 * transcription. That keeps the cost proportional to what is actually needed
 * rather than to the length of the document.
 */
async function ocrTailForSchedules(opts: {
  pdfPath: string;
  tmpDir: string;
  dpi: number;
  fromPage: number;
  totalPages: number;
  maxPages: number;
}): Promise<{ text: string[]; schedulePages: number[]; covered: number; failedPages: number[] }> {
  const { pdfPath, tmpDir, dpi, fromPage, totalPages } = opts;
  const tailPrefix = path.join(tmpDir, "tail");
  const text: string[] = [];
  const schedulePages: number[] = [];
  const failedPages: number[] = [];

  // A hard ceiling on the tail pass, so a pathological 500-page document
  // cannot run up an unbounded bill.
  const TAIL_PAGE_CAP = 40;
  const lastPage = Math.min(totalPages, fromPage + TAIL_PAGE_CAP - 1);

  try {
    await execFileAsync(
      "pdftoppm",
      ["-png", "-r", String(dpi), "-f", String(fromPage), "-l", String(lastPage), pdfPath, tailPrefix],
      { maxBuffer: 16 * 1024 * 1024 }
    );
  } catch (err) {
    logger.warn("ocr.tail_render_failed", { error: String(err).slice(0, 200) });
    return { text, schedulePages, covered: 0, failedPages };
  }

  const files = (await fs.readdir(tmpDir))
    .filter((f) => f.startsWith("tail-") && f.endsWith(".png"))
    .sort();

  let covered = 0;
  for (const file of files) {
    // pdftoppm names its output by the ABSOLUTE page number, zero-padded —
    // "tail-31.png" is page 31 of the document, not the 31st file rendered.
    // Parsing the number out of the filename is therefore exact; adding the
    // start page on top of it would double-count.
    const pageNo = Number(/tail-(\d+)\.png$/.exec(file)?.[1] ?? 0);
    if (!pageNo) continue;
    const img = await fs.readFile(path.join(tmpDir, file));
    const b64 = img.toString("base64");
    try {
      const verdict = await chat(
        [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
              { type: "text", text: OCR_CLASSIFY_PROMPT },
            ],
          },
        ],
          60,
          `ocr-classify-page${pageNo}`,
        { vision: true }
      );
      covered += 1;
      if (!/^\s*YES\b/i.test(verdict ?? "")) continue;

      // It looks like a schedule — transcribe it properly.
      const full = await chat(
        [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
              { type: "text", text: OCR_TRANSCRIBE_PROMPT },
            ],
          },
        ],
        4000,
        `ocr-page${pageNo}`,
        { vision: true }
      );
      if (full && !looksLikeChatInstruction(full)) {
        text.push(`[PAGE ${pageNo}]\n${full}`);
        schedulePages.push(pageNo);
      } else if (full) {
        failedPages.push(pageNo);
        logger.warn("ocr.tail_page_not_a_transcription", { page: pageNo });
      }
    } catch (err) {
      failedPages.push(pageNo);
      logger.warn("ocr.tail_page_failed", { page: pageNo, error: String(err).slice(0, 200) });
    }
  }

  logger.info("ocr.tail_scanned", {
    fromPage,
    toPage: lastPage,
    pagesRendered: files.length,
    schedulePages,
  });
  return { text, schedulePages, covered, failedPages };
}

/** Total page count, via pdfinfo. Returns 0 when it cannot be read. */
async function pdfPageCount(pdfPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("pdfinfo", [pdfPath], { maxBuffer: 1024 * 1024 });
    const m = /^Pages:\s+(\d+)/m.exec(stdout);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

/**
 * Does this transcribed page look like it holds a works schedule?
 *
 * The signals are the headings and column labels Malaysian tender documents
 * use for the bill of quantities and the schedule of rates.
 */
const SCHEDULE_HEADINGS = [
  /senarai\s+kuantiti/i,
  /senarai\s+harian/i,
  /jadual\s+harga/i,
  /bill\s+\d+\s*:/i,
  /ringkasan\s+sebut\s+harga/i,
  /borang\s+sebut\s+harga/i,
  /kuantiti\s+dan\s+harga/i,
  /bill\s+of\s+quantities/i,
  /schedule\s+of\s+rates/i,
];
/** Column headers that only appear on a priced/quantified schedule. */
const SCHEDULE_COLUMNS = [
  /kuantiti/i,
  /harga\s*\(\s*rm\s*\)/i,
  /jumlah\s*\(\s*rm\s*\)/i,
  /\bunit\b.*\bkuantiti\b/i,
];

export function looksLikeSchedulePage(text: string): boolean {
  if (SCHEDULE_HEADINGS.some((re) => re.test(text))) return true;
  // Two column signals — a single mention of "harga" is far too common in
  // tender prose to mean a schedule.
  return SCHEDULE_COLUMNS.filter((re) => re.test(text)).length >= 2;
}
