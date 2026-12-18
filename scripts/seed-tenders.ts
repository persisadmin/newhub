/**
 * Seed the tender collection from the scraper's merged JSON.
 *
 * Run:  node node_modules/tsx/dist/cli.mjs scripts/seed-tenders.ts
 */
import { importTenders, listTenders, tenderFacets, tenderStats } from "../lib/services/tenders";
import { getDb } from "../lib/db";

async function main() {
  const result = await importTenders();
  console.log("import:", JSON.stringify(result, null, 2));

  const db = await getDb();
  const count = await db.collection("tenders").countDocuments();
  console.log("collection size:", count);

  const stats = await tenderStats();
  console.log("stats:", stats);

  const facets = await tenderFacets();
  console.log("facets:", facets);

  const page = await listTenders({ perPage: 5 });
  console.log(`\nfirst page: ${page.total} total, showing ${page.tenders.length}`);
  for (const t of page.tenders) {
    console.log(
      `  ${t.noTender.padEnd(22).slice(0, 22)} ${String(t.daysToClose).padStart(3)}d  ${(t.gredCidb || "-").padEnd(5)} ${t.projectName.slice(0, 52)}`,
    );
  }

  // A grade filter smoke test.
  const g5 = await listTenders({ gred: "G5", perPage: 5 });
  console.log(`\nG5 filter: ${g5.total} rows`);
  for (const t of g5.tenders) {
    console.log(`  grade=${t.gredCidb}  ${t.projectName.slice(0, 50)}`);
  }

  // A text search smoke test.
  const q = await listTenders({ q: "sekolah", perPage: 5 });
  console.log(`\nsearch "sekolah": ${q.total} rows`);
  for (const t of q.tenders) {
    console.log(`  ${t.projectName.slice(0, 60)}`);
  }

  process.exit(0);
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
