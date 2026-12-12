/**
 * Read a tender PDF's drawing sheets and show what PERSIS would add to the BOQ.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/extract-drawings.ts <file.pdf> [--pages 12-15] [--max-pages 8] [--out out/drawings.json]
 *
 * Env: reads ../var.json (production config) then .env.local, then process.env.
 * Needs one vision-capable provider in the chain (Kimi K3 / Minimax M3 / Gemini).
 *
 * This is the same code path the pipeline runs (lib/services/drawings), so the
 * BOQ rows printed here are exactly the rows a tender run would insert.
 */
import fs from "node:fs";
import path from "node:path";
import { extractDrawings } from "../lib/services/drawings/extract";
import { drawingToBoqLines } from "../lib/services/drawings/to-boq";
import { measurePage } from "../lib/services/drawings/classify";
import { pdfInfo, renderGrayPages, withTempPdf } from "../lib/services/drawings/render";

function loadEnv() {
  const candidates = [path.resolve(process.cwd(), "..", "var.json"), path.resolve(process.cwd(), "var.json")];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, string>;
      for (const [k, v] of Object.entries(json)) if (!process.env[k]) process.env[k] = String(v);
      return p;
    } catch {
      /* ignore malformed */
    }
  }
  return null;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function parseRange(spec: string | undefined): Set<number> | null {
  if (!spec) return null;
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out.size ? out : null;
}

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith("--")) {
    console.error("usage: extract-drawings.ts <file.pdf> [--pages 12-15] [--max-pages N] [--out path.json]");
    process.exit(2);
  }
  const envSrc = loadEnv();
  console.log(`env: ${envSrc ? path.basename(envSrc) : "process env only"}`);

  const buf = fs.readFileSync(file);
  const only = parseRange(arg("pages"));
  const maxPages = arg("max-pages") ? Number(arg("max-pages")) : undefined;

  // --- 1. Classification (free: no tokens) ---
  const metrics = await withTempPdf(buf, async (pdfPath) => {
    const info = await pdfInfo(pdfPath);
    const gray = await renderGrayPages(pdfPath, { dpi: 100, firstPage: 1, lastPage: info.pages });
    return gray.map((p) => measurePage(p.page, p.width, p.height, p.pixels));
  });
  console.log(`\npages ${metrics.length}`);
  for (const m of metrics) {
    if (only && !only.has(m.page)) continue;
    console.log(
      `  p${String(m.page).padStart(2)}  ${m.kind.padEnd(7)} ink ${(m.inkRatio * 100).toFixed(2)}%  ` +
        `rules ${m.verticalRules}v/${m.horizontalRules}h  rows text ${m.textRows} drawn ${m.drawnRows}`
    );
  }

  // --- 2. Vision extraction of the drawing pages ---
  const t0 = Date.now();
  const { pages, summary } = await extractDrawings(buf, {
    maxPages,
    onlyPages: only ? [...only] : undefined,
    onProgress: (done, total, page) => console.log(`  reading page ${page} (${done + 1}/${total})`),
  });
  console.log(`\nsummary: ${JSON.stringify(summary)}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  // --- 3. Exactly the BOQ rows the pipeline would insert ---
  const lines = drawingToBoqLines(pages);
  console.log(`\nBOQ rows from drawings: ${lines.length}`);
  for (const l of lines.slice(0, 60)) {
    console.log(
      `  ${l.itemNo.padEnd(9)} ${String(l.quantity).padStart(9)} ${(l.unit ?? "").padEnd(5)} ` +
        `${l.description.slice(0, 70)}` +
        (l.drawingRef.basis === "derived" ? `   [${l.drawingRef.derivation ?? "derived"}]` : "   [printed]")
    );
  }
  if (lines.length > 60) console.log(`  ... ${lines.length - 60} more`);

  const out = arg("out") ?? path.join("out", `drawings-${path.basename(file, ".pdf")}.json`);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ metrics, pages, boqLines: lines }, null, 2));
  console.log(`\nwrote ${path.resolve(out)}`);

  const withErrors = pages.filter((p) => p.error || p.legibility === "poor");
  if (withErrors.length) console.log(`pages needing attention: ${withErrors.map((p) => p.page).join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
