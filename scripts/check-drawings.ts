/**
 * Drawing-intelligence checks.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-drawings.ts
 *
 * Covers the deterministic half of the drawing feature — the part that must not
 * regress silently: page classification thresholds, crop planning, quantity
 * validation, dedupe, and the BOQ merge rules. The vision half is exercised
 * end-to-end by scripts/extract-drawings.ts on a real PDF.
 */
import { classifyMetrics, geometryScore, prefilterKind } from "../lib/services/drawings/classify";
import { findScheduleBand, headerBand, planTiles, titleBand } from "../lib/services/drawings/regions";
import { validateQuantities, mergeQuantities } from "../lib/services/drawings/extract";
import { drawingToBoqLines, mergeIntoBoq, unitForBoq } from "../lib/services/drawings/to-boq";
import { measurePage } from "../lib/services/drawings/classify";
import type { DrawingPageResult, PageMetrics } from "../lib/services/drawings/types";

let failures = 0;
let checks = 0;
function check(name: string, actual: unknown, expected: unknown) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}
function ok(name: string, cond: boolean, detail?: unknown) {
  checks++;
  if (!cond) {
    failures++;
    console.error(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

type M = Omit<PageMetrics, "kind">;
const base: M = { page: 1, inkRatio: 0.03, verticalRules: 0, horizontalRules: 0, textRows: 150, drawnRows: 0, longestRun: 0.02 };

/* ---------------- page classification ---------------- */

check("prose page is text", classifyMetrics({ ...base }), "text");
check(
  "site photo is photo",
  classifyMetrics({ ...base, inkRatio: 0.24, verticalRules: 0, horizontalRules: 0, drawnRows: 2 }),
  "photo"
);
check(
  "framed sheet with linework is drawing",
  classifyMetrics({ ...base, verticalRules: 4, horizontalRules: 6, drawnRows: 30, textRows: 40, longestRun: 0.4 }),
  "drawing"
);
check(
  "ruled form without linework is form",
  classifyMetrics({ ...base, horizontalRules: 8, drawnRows: 2, textRows: 200 }),
  "form"
);
check("blank page is skipped by the prefilter", prefilterKind({ ...base, inkRatio: 0.001 }), "skip");
check("photo is skipped by the prefilter", prefilterKind({ ...base, inkRatio: 0.25 }), "skip");
check("ordinary page is a candidate", prefilterKind(base), "candidate");

// Ranking: a linework-heavy page must outrank a prose page with the same ink.
const sheetScore = geometryScore({ ...base, verticalRules: 6, horizontalRules: 8, drawnRows: 40, textRows: 30, longestRun: 0.5 });
const proseScore = geometryScore({ ...base, textRows: 220, drawnRows: 2 });
ok("drawing sheet outranks prose", sheetScore > proseScore, { sheetScore, proseScore });

/* ---------------- crop planning ---------------- */

const tiles = planTiles({ width: 2480, height: 3506 });
check("four plan tiles by default", tiles.length, 4);
ok(
  "tiles overlap so a mark on a boundary survives",
  tiles[1].x < 0.5 && tiles[1].x + tiles[1].width > 0.5,
  tiles[1]
);
ok("title band sits bottom-right", titleBand().x > 0.5 && titleBand().y > 0.8, titleBand());
check("header band spans full width", headerBand().width, 1);

// A synthetic table page: 40 dark rows spaced 12 px, 200 px wide.
const W = 200, H = 400;
const px = Buffer.alloc(W * H, 255);
for (let y = 100; y < 300; y += 12) for (let x = 10; x < 190; x++) px[y * W + x] = 0;
const band = findScheduleBand({ page: 1, width: W, height: H, pixels: px }, { minRuleRows: 5 });
ok("schedule band found on a ruled block", band !== null && band.ruleRows >= 10, band);
const blankPx = Buffer.alloc(W * H, 255);
check("no schedule band on a blank page", findScheduleBand({ page: 1, width: W, height: H, pixels: blankPx }), null);

// measurePage must see the rules it was given.
const measured = measurePage(1, W, H, px);
ok("measurePage counts horizontal rules", measured.horizontalRules >= 10, measured);

/* ---------------- quantity validation ---------------- */

const warnings: string[] = [];
const kept = validateQuantities(
  [
    { description: "Ready-mix concrete G30", quantity: 1.25, unit: "M³", basis: "printed" },
    { description: "High yield bar T12", quantity: 24.9, unit: "kg", basis: "derived", derivation: "8 x 4.2 x 0.888" },
    { description: "Window 1200x1200 casement", quantity: 9, unit: "nos", basis: "printed" },
    { description: "Derived without working", quantity: 5, unit: "kg", basis: "derived" },
    { description: "Bad unit", quantity: 2, unit: "elephant", basis: "printed" },
    { description: "Zero quantity", quantity: 0, unit: "m", basis: "printed" },
    { description: "Negative", quantity: -3, unit: "m", basis: "printed" },
    { description: "Absurd", quantity: 999999999, unit: "m", basis: "printed" },
    { description: "Salinan Sijil Perolehan Kerja Kerajaan", quantity: 1, unit: "item", basis: "printed" },
    { description: "Borang Sebut Harga", quantity: 1, unit: "lot", basis: "printed" },
  ],
  "p1-t1",
  warnings
);
check("unit normalisation + filtering", kept.map((k) => k.unit), ["m3", "kg", "no"]);
check("derived needs shown working", kept.filter((k) => k.basis === "derived").length, 1);
ok("administrative rows rejected", kept.every((k) => !/sijil|borang/i.test(k.description)), kept.map((k) => k.description));
ok("rejections are reported", warnings.length >= 3, warnings.length);
ok("provenance tile recorded", kept.every((k) => k.tileId === "p1-t1"));

/* ---------------- quantity merge ---------------- */

const merged = mergeQuantities(
  [{ description: "Ready-mix concrete G30", quantity: 1.2, unit: "m3", basis: "printed" } as never],
  [
    { description: "ready mix concrete  g30", quantity: 1.25, unit: "m3", basis: "printed" } as never,
    { description: "Sand", quantity: 4, unit: "m3", basis: "printed" } as never,
  ]
);
check("duplicate keeps the larger figure", merged.find((m) => /concrete/i.test(m.description))?.quantity, 1.25);
check("distinct items both survive", merged.length, 2);

/* ---------------- BOQ mapping ---------------- */

const page: DrawingPageResult = {
  page: 12,
  kind: "drawing",
  metrics: { ...base, kind: "drawing" },
  sheet: { drawingNo: "PPD/SH/01", title: "PELAN LANTAI" },
  notes: [],
  gridLabels: ["A", "1"],
  memberMarks: ["B1"],
  dimensions: [],
  quantities: [
    { description: "Beam B1 concrete G30", quantity: 0.375, unit: "m3", basis: "derived", derivation: "0.25 x 0.5 x 3.0", section: "Concrete", mark: "B1", tileId: "p12-t4" },
    { description: "Tingkap casement 1200x1200", quantity: 9, unit: "no", basis: "printed", section: "Doors Windows", mark: null, tileId: "p12-t5" },
    { description: "Preliminaries and site setup", quantity: 1, unit: "ls", basis: "printed", section: "Preliminaries", mark: null, tileId: "p12-t5" },
  ],
  tiles: [],
  legibility: "clear",
  warnings: [],
};
const boq = drawingToBoqLines([page]);
check("one BOQ line per quantity", boq.length, 3);
check("item numbers carry the page", boq[0].itemNo.startsWith("DWG12."), true);
check("unit mapped for BOQ", boq.find((l) => /Tingkap/.test(l.description))?.unit, "nos");
check("preliminaries ordered first", boq[0].description.toLowerCase().includes("preliminaries"), true);
check(
  "provenance travels with the line",
  boq.find((l) => l.description.includes("Beam"))?.drawingRef,
  { page: 12, drawingNo: "PPD/SH/01", sheetTitle: "PELAN LANTAI", tileId: "p12-t4", basis: "derived", derivation: "0.25 x 0.5 x 3.0", mark: "B1" }
);
check("unit mapping table", [unitForBoq("no"), unitForBoq("m2"), unitForBoq("ls")], ["nos", "m2", "L.S"]);

/* ---------------- merge into the prose BOQ ---------------- */

const textLines = [
  { itemNo: "B1.1", description: "Beam B1 concrete G30", quantity: 0.4 as number | null, unit: "m3" },
  { itemNo: "B2.1", description: "Tingkap casement 1200mm x 1200mm aluminium", quantity: null as number | null, unit: "nos" },
  { itemNo: "C1.1", description: "Earthworks to formation", quantity: 120 as number | null, unit: "m3" },
];
const folded = mergeIntoBoq(textLines, boq);
check("prose quantity is never overwritten by a drawing", folded.find((l) => l.itemNo === "B1.1")?.quantity, 0.4);
ok("empty prose quantity is filled from the drawing", folded.find((l) => l.itemNo === "B2.1")?.quantity === 9, folded.find((l) => l.itemNo === "B2.1"));
ok("unrelated prose line untouched", folded.find((l) => l.itemNo === "C1.1")?.quantity === 120);
ok("new drawing items appended", folded.length > textLines.length, folded.length);
ok("text lines marked as text", folded.find((l) => l.itemNo === "B1.1")?.source === "text");
ok("appended drawing lines keep source", folded.some((l) => l.source === "drawing"));

/* ---------------- summary ---------------- */

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
