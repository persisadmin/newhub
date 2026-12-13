/**
 * One-off import of the published rate schedules into the benchmark library.
 *
 * The schedules are published as IMAGES, so they are read with the vision
 * model (see lib/services/qso-rates.ts) and written as `benchmark_prices`
 * documents — the same collection the pricing engine matches against.
 *
 * The weekly scheduler runs the SAME code (lib/services/price-refresh.ts), so
 * there is one implementation of the row mapping, not two that can drift. This
 * script is for a manual run.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/import-qso-rates.ts
 *   node node_modules/tsx/dist/cli.mjs scripts/import-qso-rates.ts --dry-run
 */
import { readFileSync } from "fs";
import { MongoClient } from "mongodb";

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  // Production env for the LLM calls and the database.
  try {
    const vars = JSON.parse(readFileSync("../var.json", "utf-8"));
    for (const [k, v] of Object.entries(vars)) {
      if (v !== undefined && v !== null && !process.env[k]) process.env[k] = String(v);
    }
  } catch {
    console.warn("Could not read ../var.json — using the ambient environment.");
  }

  // Fail fast on a missing database, rather than after paying for the vision
  // calls.
  const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017");
  await client.connect();
  await client.db(process.env.MONGODB_DB ?? "persis").command({ ping: 1 });
  await client.close();

  const { refreshPublishedRates } = await import("../lib/services/price-refresh");
  const result = await refreshPublishedRates({ dryRun });

  const secs = Math.round(result.durationMs / 1000);
  console.log(`\n${dryRun ? "Would write" : "Wrote"} ${result.totalWritten} rows in ${secs}s\n`);
  for (const s of result.schedules) {
    const state = s.error ? `FAILED: ${s.error}` : `${s.rowsWritten} written (${s.rowsRead} read)`;
    console.log(`  ${s.key.padEnd(22)} ${state}`);
  }

  if (result.schedules.some((s) => s.error)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
