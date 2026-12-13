/**
 * Offline checks for the lump-sum path.
 *
 * Two bugs motivated this:
 *
 *  1. Gate 1 required TWO lump-sum keyword hits to classify a document as
 *     lump-sum. Real tenders mention it once, so a lump sum fell through to the
 *     measured-BOQ path and the provisional feature never fired.
 *
 *  2. deriveProvisionalBoq asks the model for the assumption behind each
 *     estimated quantity ("crew, plant, method"), but boqToParsedLines dropped
 *     it, so the reasoning was paid for and thrown away.
 *
 * Both are asserted here against the real functions, not a copy.
 */
import { readFileSync } from "fs";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) { failures++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`  ok ${name}`);
}

async function main() {
  const vars = JSON.parse(readFileSync("../var.json", "utf8"));
  for (const [k, v] of Object.entries(vars)) if (v != null && !process.env[k]) process.env[k] = String(v);

  const { classifyTenderDocument } = await import("../lib/services/tender-classify");
  const { boqToParsedLines } = await import("../lib/services/llm/boq-extractor");
  const { normaliseItem } = await import("../lib/services/extraction");

  // Padding so the document clears the MIN_TEXT gate without adding BOQ rows.
  const prose = "Kerja-kerja mengecat dan membaik pulih bangunan sedia ada termasuk pembersihan tapak. ".repeat(6);

  console.log("\nsingle Phrase must be enough to classify a lump sum:");
  const singles: Array<[string, string]> = [
    ["harga pukal", "Sebut harga hendaklah dibuat secara harga pukal bagi keseluruhan kerja."],
    ["wang pukal", "Sejumlah wang pukal ringgit Malaysia hendaklah dinyatakan."],
    ["jumlah wang pukal", "Jumlah wang pukal bagi kerja ini ialah tetap."],
    ["English lump sum", "This contract is awarded on a lump sum basis. No quantities are provided."],
    ["jumlah harga tetap", "Jumlah harga tetap bagi keseluruhan kontrak."],
    ["sebutan harga secara lump", "Sebutan harga adalah secara lump sum."],
  ];
  for (const [label, sentence] of singles) {
    const r = classifyTenderDocument(`${sentence}\n\n${prose}`);
    check(`${label} alone → lumpsum`, r.type === "lumpsum", `got ${r.type} (strong=${r.signals.lumpsumStrongHits})`);
  }

  console.log("\nweak wording still needs corroboration:");
  const weakOnce = classifyTenderDocument(`Ringkasan tawaran.\n\n${prose}`);
  check("one weak phrase alone is NOT decisive", weakOnce.type !== "lumpsum", `got ${weakOnce.type}`);
  const weakTwice = classifyTenderDocument(`Ringkasan tawaran.\n\nRingkasan tender disediakan.\n\n${prose}`);
  check("two weak phrases → lumpsum", weakTwice.type === "lumpsum", `got ${weakTwice.type}`);

  console.log("\na real measured BOQ is not stolen by lump-sum wording:");
  // Layout 1 rows: item no, description, quantity, unit — the line ends at the unit.
  const rows = Array.from({ length: 20 }, (_, i) => `${i + 1}  Excavate trenches for foundation  120.00  m3`).join("\n");
  const measured = classifyTenderDocument(`Lump sum note in conditions.\n\n${rows}\n\n${prose}`);
  check("20 measured rows beats a lump-sum mention", measured.type === "measured_boq", `got ${measured.type}`);
  check("boqRowsFound confirms measured rows were seen", measured.signals.boqRowsFound >= 12, `rows=${measured.signals.boqRowsFound}`);

  console.log("\nderived quantity assumptions survive to the stored line:");
  const derived = boqToParsedLines({
    sections: [{
      section_no: "1",
      section_title: "Earthworks",
      items: [{
        item_no: "1.1",
        description: "Excavate foundation trenches",
        unit: "m3",
        quantity: 420,
        notes: "Based on 14 pad footings 1.5m x 1.5m x 2m; 1 excavator + 2 labourers for 6 days.",
      }],
    }],
  });
  check("one line produced", derived.length === 1);
  check("quantity kept", derived[0]?.quantity === 420);
  check("section kept", derived[0]?.section === "1 — Earthworks", `got ${derived[0]?.section}`);
  check("NOTES SURVIVE (the bug)", Boolean(derived[0]?.notes), "notes were dropped");
  check("note content is the model's own reasoning",
    Boolean(derived[0]?.notes?.includes("excavator")), `got ${derived[0]?.notes}`);

  console.log("\nnotes reach the normalised item, not just the parsed line:");
  const norm = normaliseItem(derived[0]!);
  check("normalised item keeps notes", Boolean(norm.notes), "notes lost during normalisation");
  check("normalised item keeps section", Boolean(norm.section));

  console.log("\na line with no notes does not gain an empty one:");
  const plain = boqToParsedLines({
    sections: [{ section_title: "Works", items: [{ item_no: "1", description: "Paint walls", unit: "m2", quantity: 100 }] }],
  });
  check("no notes field when the model gave none", plain[0]?.notes === undefined);
  check("no empty-string notes from whitespace", (() => {
    const l = boqToParsedLines({ sections: [{ items: [{ description: "x", quantity: 1, notes: "   " }] }] });
    return l[0]?.notes === undefined;
  })());

  console.log(failures === 0 ? "\nAll lump-sum checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
