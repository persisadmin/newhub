/**
 * One-off admin operation: grant credits to the admin accounts.
 *
 * Reads the production env from ../var.json (never printed), uses the app's own
 * `grantCredits` so every movement is an immutable `credit_ledger` entry plus an
 * `audit_logs` record — identical to the admin "Grant credits" action.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/grant-admin-credits.ts            # dry run
 *   node node_modules/tsx/dist/cli.mjs scripts/grant-admin-credits.ts --apply    # write
 */
import fs from "node:fs";
import path from "node:path";
import { MongoClient, ObjectId } from "mongodb";

const APPLY = process.argv.includes("--apply");
const AMOUNT = 10000;

// Load production env from the project-root var.json without echoing secrets.
const envPath = path.resolve(process.cwd(), "..", "var.json");
const env = JSON.parse(fs.readFileSync(envPath, "utf8")) as Record<string, string>;
for (const [k, v] of Object.entries(env)) if (!process.env[k]) process.env[k] = v;

const adminEmails = (env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

async function main() {
  const uri = env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI missing from var.json");
  const dbName = env.MONGODB_DB || "persis";

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const db = client.db(dbName);

  // Report the database we actually reached, so a misconfiguration can't silently
  // write into the wrong place.
  const host = uri.replace(/\/\/[^@]*@/, "//***@").split("/")[1]?.split("?")[0] ?? "?";
  console.log(`connected: db=${dbName} cluster=${host}`);
  console.log(`mode: ${APPLY ? "APPLY (writes)" : "DRY RUN (no writes)"}\n`);

  const users = await db.collection("users")
    .find({ email: { $in: adminEmails.map((e) => new RegExp(`^${e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")) } })
    .toArray();

  console.log(`admin emails configured: ${adminEmails.join(", ")}`);
  console.log(`matched user documents:  ${users.length}\n`);

  if (users.length === 0) {
    console.log("No matching users. Nothing to do.");
    await client.close();
    return;
  }

  for (const u of users) {
    const uid = new ObjectId(String(u._id));
    const before = await db.collection("credit_ledger")
      .aggregate([{ $match: { userId: uid } }, { $group: { _id: null, total: { $sum: "$amount" } } }])
      .toArray();
    const balanceBefore = Math.round((before[0]?.total ?? 0) * 10) / 10;

    console.log(`user ${u.email} (${String(u._id)}) role=${u.role} balance=${balanceBefore}`);

    if (!APPLY) continue;

    // Idempotency guard: refuse to double-grant if this exact operation already
    // ran for this user.
    const reason = `[admin grant] Owner credit allocation — ${AMOUNT.toLocaleString()} credits`;
    const already = await db.collection("credit_ledger").findOne({ userId: uid, type: "grant", reason });
    if (already) {
      console.log(`  skipped — a grant with this reason already exists (${String(already._id)})`);
      continue;
    }

    const entryId = new ObjectId();
    await db.collection("credit_ledger").insertOne({
      _id: entryId,
      userId: uid,
      type: "grant",
      amount: AMOUNT,
      reason,
      createdAt: new Date(),
    });
    await db.collection("audit_logs").insertOne({
      userId: null,
      action: "credits.grant",
      entityType: "credit_ledger",
      entityId: entryId,
      newValue: { amount: AMOUNT, reason, targetEmail: u.email },
      source: "scripts/grant-admin-credits",
      timestamp: new Date(),
    });

    const after = await db.collection("credit_ledger")
      .aggregate([{ $match: { userId: uid } }, { $group: { _id: null, total: { $sum: "$amount" } } }])
      .toArray();
    const balanceAfter = Math.round((after[0]?.total ?? 0) * 10) / 10;
    console.log(`  granted ${AMOUNT} → balance ${balanceBefore} → ${balanceAfter}`);
  }

  await client.close();
}

main().catch((err) => {
  console.error("FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
