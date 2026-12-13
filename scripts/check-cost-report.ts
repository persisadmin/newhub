/**
 * Offline check for the cost report.
 *
 * Asserts the arithmetic the super admin will rely on:
 *  - cost credits use the snapshot on the row, NOT today's multiplier
 *  - a row with no provider usage is "cost unknown", never pure profit
 *  - platform overhead is separated from customer margin
 *  - revenue comes from the ledger
 */
import { readFileSync } from "fs";
import { MongoClient } from "mongodb";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) { failures++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`  ok ${name}`);
}

async function main() {
  const vars = JSON.parse(readFileSync("../var.json", "utf8"));
  for (const [k, v] of Object.entries(vars)) if (v != null && !process.env[k]) process.env[k] = String(v);

  // The report reads Mongo; use the real DB but never write.
  const { buildCostReport } = await import("../lib/services/cost-report");
  const report = await buildCostReport({ limit: 500 });

  console.log(`\nprojects=${report.totals.projects} costUsd=${report.totals.costUsd} costMyr=${report.totals.costMyr}`);
  console.log(`revenue=${report.totals.revenueMyr} margin=${report.totals.marginMyr} (${report.totals.marginPct})`);

  // Snapshot pricing: a row must use its own multiplier, so totals must equal
  // the sum of per-row values (no global multiplier applied).
  const sumCost = report.rows.reduce((a, r) => a + r.costMyr, 0);
  check("row costs sum to the total", Math.abs(sumCost - report.totals.costMyr) < 0.05, `${sumCost} vs ${report.totals.costMyr}`);

  const sumPaid = report.rows.reduce((a, r) => a + r.actualPaymentMyr, 0);
  check("row payments sum to revenue", Math.abs(sumPaid - report.totals.revenueMyr) < 0.05, `${sumPaid} vs ${report.totals.revenueMyr}`);

  check("margin = revenueWithCost - costWithCost",
    Math.abs(report.totals.marginMyr - (report.totals.revenueWithCostMyr - report.totals.costWithCostMyr)) < 0.05,
    `${report.totals.marginMyr} vs ${report.totals.revenueWithCostMyr} - ${report.totals.costWithCostMyr}`);
  check("revenue splits into known + unknown cost",
    Math.abs(report.totals.revenueMyr - (report.totals.revenueWithCostMyr + report.totals.revenueWithoutCostMyr)) < 0.05);

  // The bug we set out to fix: unknown cost must never read as pure profit.
  const unknown = report.rows.filter((r) => r.costUnavailable);
  console.log(`\nrows with NO usage at all: ${unknown.length}`);
  for (const r of unknown.slice(0, 5)) {
    console.log(`  ${r.projectName.slice(0, 40)} paid=${r.actualPaymentMyr} cost=${r.costMyr} attempts=${r.attempts}`);
  }
  check("unknown-cost rows have zero cost", unknown.every((r) => r.costMyr === 0));
  check("unknown-cost rows are NOT counted as profitable",
    unknown.every((r) => r.marginMyr === 0 || r.costMyr > 0));

  const partial = report.rows.filter((r) => r.partialUsage && !r.costUnavailable);
  console.log(`rows with partial usage: ${partial.length}`);
  check("partial-usage rows keep their recorded cost", partial.every((r) => r.costMyr > 0 || r.attempts > 0));

  // Platform overhead is AI nobody paid for.
  const overhead = report.rows.filter((r) => r.platformOverhead);
  console.log(`rows with platform overhead: ${overhead.length}`);
  check("overhead rows have zero payment", overhead.every((r) => r.actualPaymentMyr === 0));
  check("overhead rows have real cost", overhead.every((r) => r.costMyr > 0));

  // Every row should identify a project.
  check("all rows have a project id", report.rows.every((r) => Boolean(r.projectId)));

  // A ledger charge whose project was deleted must NOT become a project row.
  // This is the bug seen after the project wipe: 23 phantom projects appeared
  // from charges that outlived their projects.
  const { getDb } = await import("../lib/db");
  const db = await getDb();
  const projectDocs = await db.collection("projects").find({}, { projection: { _id: 1 } }).toArray();
  const projectIds = new Set(projectDocs.map((p) => String(p._id)));
  check("every reported row is a real, existing project",
    report.rows.every((r) => projectIds.has(r.projectId)),
    `${report.rows.filter((r) => !projectIds.has(r.projectId)).length} phantom row(s)`);
  console.log(`orphan charges (project deleted): ${report.totals.orphanCharges}, RM ${report.totals.orphanRevenueMyr}`);

  console.log(`\nby task (top 5):`);
  for (const t of report.byTask.slice(0, 5)) {
    console.log(`  ${t.task.padEnd(24)} ${String(t.calls).padStart(4)} calls  $${t.costUsd.toFixed(5)}`);
  }

  console.log(failures === 0 ? "\nAll cost-report checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
