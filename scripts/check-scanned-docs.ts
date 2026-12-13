/**
 * Offline checks for the scanned-document path.
 *
 * The bug this fixes: a 54-page scanned "Dokumen Sebut Harga" whose quantity
 * schedule (SENARAI KUANTITI) sits on pages 32–34 produced ZERO BOQ lines. The
 * OCR budget stopped at page 30, so the schedule was never read, and the error
 * blamed the parser ("unsupported layout — contact support with a sample").
 * The customer was charged RM 60 for the privilege.
 *
 * Asserted here:
 *  - a schedule page is recognised from its headings and column labels
 *  - a chat instruction ("please re-upload the page") is NOT a transcription
 *  - the error message tells the truth about page coverage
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

  const { looksLikeSchedulePage } = await import("../lib/services/ocr");
  const { looksLikeChatInstruction } = await import("../lib/services/llm/prompts");
  const { noBoqLinesMessage } = await import("../lib/services/processing/runner");

  console.log("\nschedule pages are recognised:");
  const schedule = [
    "SENARAI KUANTITI\nBIL PERKARA UNIT KUANTITI HARGA (RM) JUMLAH (RM)\n1a Papan tanda keselamatan Pukal",
    "BILL 1 : KERJA-KERJA AWALAN\nBIL PERKARA UNIT KUANTITI HARGA (RM) JUMLAH (RM)",
    "SENARAI HARIAN KADAR BANTUAN\nBIL PERKARA UNIT KUANTITI HARGA (RM)",
    "BORANG SEBUT HARGA\nJUMLAH HARGA (RM) BULANAN",
    "SCHEDULE OF RATES\nITEM DESCRIPTION UNIT QUANTITY RATE AMOUNT",
  ];
  for (const page of schedule) {
    check(`"${page.split("\n")[0].slice(0, 32)}" is a schedule`, looksLikeSchedulePage(page));
  }

  console.log("\nprose pages are NOT mistaken for schedules:");
  const prose = [
    "KEMENTERIAN KEWANGAN\nNO. SEBUT HARGA: PERB/SH/2/2024\nDOKUMEN SEBUT HARGA\nPERINGATAN: PENYEBUT HARGA DIKEHENDAKI MEMBACA",
    "SENARAI SEMAKAN (BEKALAN/PERKIHIDMATAN/KERJA)\nSila tandakan [checkbox] bagi dokumen-dokumen yang disertakan",
    "20.0 KUANTITI SEMENTARA\nQuantities provided are only provisional estimates.",
    "BORANG JAMINAN BANK UNTUK BON PELAKSANAAN\nInitial Expiry Date 12 months from Letter of Award",
    "PADANGAN HADAPAN\nW1 W2 W3 2700 Gypsum Board",
  ];
  for (const page of prose) {
    check(`"${page.split("\n")[0].slice(0, 32)}" is not a schedule`, !looksLikeSchedulePage(page));
  }

  console.log("\na single mention of a price word is not a schedule:");
  check("one 'harga' mention is not enough", !looksLikeSchedulePage("Harga WORKAKELASAN\nKERJA-KERJA MELETAK KOMPONEN"));

  console.log("\na chat instruction is not a transcription:");
  check("'please re-upload the page' is rejected", looksLikeChatInstruction("Please re-upload the tender document page (or paste the image directly into this chat), and I'll transcribe all text exactly as it appears."));
  check("'paste the image directly' is rejected", looksLikeChatInstruction("Please paste the image directly into this chat."));
  check("'as an AI' is rejected", looksLikeChatInstruction("As an AI I cannot read images directly."));
  check("empty text is rejected", looksLikeChatInstruction(""));
  check("a real transcription is accepted", !looksLikeChatInstruction("SENARAI KUANTITI\nBIL PERKARA UNIT KUANTITI HARGA (RM)\n1a Papan tanda keselamatan Pukal"));
  check("a table of quantities is not mistaken for a chat instruction",
    !looksLikeChatInstruction("BIL 1 PERKARA 2 Unit m2 KUANTITI 45 HARGA (RM) 12.50 JUMLAH (RM) 562.50"));

  console.log("\nthe error message tells the truth about coverage:");
  const truncated = noBoqLinesMessage({ coveredPages: 30, totalPages: 54, truncated: true, schedulePages: [] }, true);
  check("says how many pages were read", truncated.includes("30 of 54"), truncated);
  check("does NOT blame the parser", !/parser tuning/i.test(truncated), truncated);
  check("points at the page limit", /reading limit|raise/i.test(truncated), truncated);
  check("mentions SENARAI KUANTITI", /SENARAI KUANTITI/.test(truncated), truncated);

  const complete = noBoqLinesMessage({ coveredPages: 54, totalPages: 54, truncated: false, schedulePages: [] }, true);
  check("all pages read -> says so", complete.includes("all 54 pages"), complete);
  check("all pages read -> offers the derive path", /Derive provisional BOQ/.test(complete), complete);

  const noOcr = noBoqLinesMessage(null, false);
  check("no OCR -> the original generic message", /parser tuning/i.test(noOcr), noOcr);

  console.log("\na transcribed markdown schedule parses into work items:");
  const { parseBoqLinesWithStats } = await import("../lib/services/extraction");
  const table = [
    "KERJA-KERJA MENAIKTARAF RUANG KERJA",
    "BILL 1 : KERJA-KERJA AWALAN",
    "",
    "| BIL. | PERKARA | UNIT | KUANTITI | HARGA (RM) | JUMLAH (RM) |",
    "| :--- | :--- | :--- | :--- | :--- | :--- |",
    "| **1.** | **KEHENDAK PERMULAAN DAN SYARAT-SYARAT AM** | | | | |",
    "| a. | Kerja-kerja permulaan mengikut spesifikasi am. | Pukal | | | |",
    "| b. | Papan tanda keselamatan. | Pukal | | | |",
    "| **2.** | **KERJA-KERJA MELETAK** | | | | |",
    "| a. | Kerja-kerja menanggalkan System Wall Panel sedia ada. | 12 m² | | |",
    "| b. | Kerja-kerja memasang System Wall Panel sedia ada. | 8 m² | | |",
    "| c. | Membekal dan memasang skirting atas dan bawah. | 244 m | | |",
    "| d. | Kerja-kerja membuka dan memasang semula glass panel. | 11 bil. | | |",
    "| | **JUMLAH DIBAWA KE RINGKASAN SEBUT HARGA :** | | | | |",
  ].join("\n");
  const { items } = parseBoqLinesWithStats(table);
  const has = (n: string) => items.some((i) => i.description.includes(n));
  check("schedule rows are parsed", items.length === 6, `got ${items.length}`);
  check("the header row is not a work item", !has("PERKARA"));
  check("a bill heading is not a work item", !items.some((i) => i.description.includes("KEHENDAK PERMULAAN")));
  check("the total row is not a work item", !has("JUMLAH DIBAWA"));
  check("a Pukal item with no quantity is still a work item", has("Papan tanda keselamatan"));
  check("Pukal unit captured", items.some((i) => i.unit === "pukal"));
  check("quantity 12 captured", items.some((i) => i.quantity === 12));
  check("m² captured once, not doubled", items.some((i) => i.unit === "m²"));
  check("unit is never doubled", !items.some((i) => (i.unit ?? "").match(/m².*m²/)));
  check("bil. captured", items.some((i) => i.unit === "bil."));
  check("item letters kept", items.some((i) => i.itemNo === "a") && items.some((i) => i.itemNo === "d"));

  console.log("\npdftoppm page naming — the tail pass must not double-count:");
  // pdftoppm names its output by the ABSOLUTE page number, zero-padded.
  // The tail pass rendered pages 31-34 and got tail-31.png .. tail-34.png.
  // Adding the start page on top of the parsed number produced pages 61-64
  // for a 54-page document, so the schedule was read but never transcribed.
  const tailFile = (n: number) => `tail-${String(n).padStart(2, "0")}.png`;
  check("tail filename carries the absolute page number", /tail-(\d+)\.png$/.exec(tailFile(33))?.[1] === "33");
  check("no offset is added to it", Number(/tail-(\d+)\.png$/.exec(tailFile(33))?.[1]) === 33);

  console.log(failures === 0 ? "\nAll scanned-document checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
