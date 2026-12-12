/**
 * One-off repair: settle projects stranded on "awaiting review".
 *
 * Before review actions re-evaluated the project, clearing every flag left the
 * project stuck on "awaiting_review" forever. This finds projects in that state
 * that actually have no flagged records left and moves them to "completed".
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/settle-stale-reviews.ts          # dry run
 *   node node_modules/tsx/dist/cli.mjs scripts/settle-stale-reviews.ts --apply  # write
 */
import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";

const APPLY = process.argv.includes("--apply");

const env = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "..", "var.json"), "utf8")) as Record<string, string>;
for (const [k, v] of Object.entries(env)) if (!process.env[k]) process.env[k] = v;

async function main() {
  const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const db = client.db(env.MONGODB_DB || "persis");

  console.log(`mode: ${APPLY ? "APPLY (writes)" : "DRY RUN (no writes)"}`);

  const stuck = await db.collection("projects").find({ status: "awaiting_review" }).toArray();
  console.log(`projects on awaiting_review: ${stuck.length}\n`);

  let settled = 0;
  for (const p of stuck) {
    const flagged = await db.collection("pricing_records").countDocuments({
      projectId: p._id,
      reviewFlag: { $ne: null },
    });
    const total = await db.collection("pricing_records").countDocuments({ projectId: p._id });
    const label = `  ${String(p._id)}  ${String(p.name ?? "").slice(0, 44).padEnd(44)} records=${total} flagged=${flagged}`;

    if (flagged > 0) { console.log(`${label}  -> still needs review, left alone`); continue; }
    if (total === 0) { console.log(`${label}  -> no priced records at all, left alone`); continue; }

    console.log(`${label}  -> ${APPLY ? "settling to completed" : "would settle to completed"}`);
    if (APPLY) {
      const res = await db.collection("projects").updateOne(
        { _id: p._id, status: "awaiting_review" },
        { $set: { status: "completed", updatedAt: new Date() } }
      );
      if (res.modifiedCount === 1) settled++;
    }
  }

  console.log(`\n${APPLY ? `settled: ${settled}` : "would settle: " + stuck.filter(() => true).length}`);
  await client.close();
}

main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : String(e)); process.exit(1); });
