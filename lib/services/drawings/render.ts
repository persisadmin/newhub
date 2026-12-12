/**
 * Poppler-backed rendering for drawing pages.
 *
 * Everything here shells out to poppler-utils (pdfinfo, pdftoppm) which the
 * production image already installs for OCR — so drawings add no new runtime
 * dependency and no native Node bindings.
 *
 * Two jobs:
 *   1. Cheap grayscale renders for page classification (no tokens).
 *   2. Exact pixel crops at high DPI for the vision model, because downscaling
 *      a full sheet destroys 2 mm dimension text.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { logger } from "@/lib/logger";

const execFileAsync = promisify(execFile);

export interface PageSize {
  widthPt: number;
  heightPt: number;
}

export interface PdfInfo {
  pages: number;
  size: PageSize;
}

/** Page count and page size (first page) via pdfinfo. */
export async function pdfInfo(pdfPath: string): Promise<PdfInfo> {
  const { stdout } = await execFileAsync("pdfinfo", [pdfPath], { maxBuffer: 4 * 1024 * 1024 });
  const pages = Number((stdout.match(/^Pages:\s+(\d+)/m) || [])[1] || 0);
  const m = stdout.match(/Page size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/i);
  const size = m ? { widthPt: parseFloat(m[1]), heightPt: parseFloat(m[2]) } : { widthPt: 595, heightPt: 842 };
  return { pages, size };
}

export interface GrayPage {
  page: number;
  width: number;
  height: number;
  /** 8-bit grayscale pixels, row-major. */
  pixels: Buffer;
}

/** Parse a binary PGM (P5) file written by `pdftoppm -gray`. */
function parsePgm(buf: Buffer): { width: number; height: number; pixels: Buffer } {
  // header: P5 <w> <h> <maxval>\n  (fields may be separated by any whitespace)
  const head = buf.subarray(0, 128).toString("latin1");
  const m = head.match(/^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/);
  if (!m) throw new Error("unsupported PGM header");
  const width = Number(m[1]);
  const height = Number(m[2]);
  const maxval = Number(m[3]);
  const offset = m[0].length;
  if (maxval > 255) throw new Error("16-bit PGM not supported");
  return { width, height, pixels: buf.subarray(offset, offset + width * height) };
}

/**
 * Render a page range to grayscale at a low DPI for classification.
 * Low DPI is deliberate: metrics only need line structure, not legibility.
 */
export async function renderGrayPages(
  pdfPath: string,
  opts: { dpi?: number; firstPage?: number; lastPage?: number } = {}
): Promise<GrayPage[]> {
  const dpi = opts.dpi ?? 100;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "persis-dwg-gray-"));
  const prefix = path.join(dir, "p");
  try {
    const args = ["-gray", "-r", String(dpi)];
    if (opts.firstPage) args.push("-f", String(opts.firstPage));
    if (opts.lastPage) args.push("-l", String(opts.lastPage));
    args.push(pdfPath, prefix);
    await execFileAsync("pdftoppm", args, { maxBuffer: 64 * 1024 * 1024 });

    const files = (await fs.readdir(dir)).filter((f) => /^p-?\d*\.pgm$/.test(f)).sort();
    const out: GrayPage[] = [];
    for (const f of files) {
      const raw = await fs.readFile(path.join(dir, f));
      const parsed = parsePgm(raw);
      const n = Number((f.match(/(\d+)\.pgm$/) || [])[1] || out.length + 1);
      out.push({ page: n, ...parsed });
    }
    return out;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface CropRequest {
  page: number;
  /** Crop box in fractions of the page (0–1), origin top-left. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Render resolution for the crop. */
  dpi: number;
}

/**
 * Render one rectangular crop of one page as PNG. Bounding box is converted
 * from page fractions to pixels using the crop DPI, which is what pdftoppm's
 * -x/-y/-W/-H expect.
 */
export async function renderCropPng(pdfPath: string, crop: CropRequest, info: PdfInfo): Promise<Buffer> {
  const pageWpx = (info.size.widthPt / 72) * crop.dpi;
  const pageHpx = (info.size.heightPt / 72) * crop.dpi;
  const x = Math.max(0, Math.round(crop.x * pageWpx));
  const y = Math.max(0, Math.round(crop.y * pageHpx));
  const w = Math.max(16, Math.min(Math.round(crop.width * pageWpx), Math.round(pageWpx) - x));
  const h = Math.max(16, Math.min(Math.round(crop.height * pageHpx), Math.round(pageHpx) - y));

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "persis-dwg-crop-"));
  const prefix = path.join(dir, "c");
  try {
    await execFileAsync(
      "pdftoppm",
      ["-png", "-r", String(crop.dpi), "-f", String(crop.page), "-l", String(crop.page),
        "-x", String(x), "-y", String(y), "-W", String(w), "-H", String(h), pdfPath, prefix],
      { maxBuffer: 64 * 1024 * 1024 }
    );
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".png")).sort();
    if (!files.length) throw new Error("pdftoppm produced no crop");
    return await fs.readFile(path.join(dir, files[0]));
  } catch (err) {
    logger.warn("drawing.crop_failed", { page: crop.page, error: String(err) });
    throw err;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Write a PDF buffer to a temp file and run `fn`, always cleaning up. */
export async function withTempPdf<T>(buf: Buffer, fn: (pdfPath: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "persis-dwg-"));
  const p = path.join(dir, "doc.pdf");
  try {
    await fs.writeFile(p, buf);
    return await fn(p);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
