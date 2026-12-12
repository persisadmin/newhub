/**
 * ONE-TIME migration: multi-provider LLM settings -> single-gateway settings.
 *
 * The old shape stored an array of providers, each with its own base URL, API
 * key and model id:
 *
 *   { providers: [{ id, name, baseUrl, model, apiKey, enabled, vision }, …] }
 *
 * The new shape is ONE gateway (base URL + API key from the Railway
 * environment) and MANY model ids (from `LLM_MODEL_IDS`):
 *
 *   { apiKey, features, disabledModels }
 *
 * This script:
 *   1. reads the legacy providers,
 *   2. picks the API key (the one used by the most providers),
 *   3. preserves the model order as the failover order,
 *   4. writes the new shape and drops the legacy `providers` field.
 *
 * The model ids themselves are NOT written to Mongo — they come from the
 * `LLM_MODEL_IDS` Railway variable, so the chain can change on redeploy.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/migrate-llm-settings.ts
 * It prints what it will do and asks for confirmation unless --apply is passed.
 */
import { readFileSync } from "fs";
import { MongoClient, ObjectId } from "mongodb";

const vars = JSON.parse(readFileSync("../var.json", "utf8"));
for (const [k, v] of Object.entries(vars)) {
  if (v !== undefined && v !== null) process.env[k] = String(v);
}

const APPLY = process.argv.includes("--apply");

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!, { maxPoolSize: 4 });
  const db = client.db(process.env.MONGODB_DB || "persis");
  const col = db.collection("settings");

  const doc = await col.findOne({ _id: "llm" as never });
  if (!doc) {
    console.log("No settings doc with _id=llm — nothing to migrate.");
    await client.close();
    return;
  }

  const legacy = (doc.providers ?? []) as Array<{
    id: string;
    name: string;
    baseUrl: string;
    model: string;
    apiKey: string;
    enabled: boolean;
    vision: boolean;
  }>;

  if (!legacy.length) {
    console.log("The settings doc already has no `providers` array — already migrated.");
    console.log("Current shape:", JSON.stringify({ ...doc, _id: "llm" }, null, 1).slice(0, 800));
    await client.close();
    return;
  }

  // The key used by the most providers wins (it is the account's main key).
  const keyCounts = new Map<string, number>();
  for (const p of legacy) {
    if (p.apiKey) keyCounts.set(p.apiKey, (keyCounts.get(p.apiKey) ?? 0) + 1);
  }
  const apiKey = [...keyCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  // Preserve the admin's failover order. Disabled models stay disabled.
  const enabledModels = legacy.filter((p) => p.enabled).map((p) => p.model);
  const disabledModels = legacy.filter((p) => !p.enabled).map((p) => p.model);
  const chain = enabledModels.length ? enabledModels : legacy.map((p) => p.model);

  const baseUrls = [...new Set(legacy.map((p) => p.baseUrl))];

  console.log("=== migration plan ===");
  console.log("legacy providers:", legacy.length);
  for (const p of legacy) {
    console.log(`  - ${p.name.padEnd(14)} ${p.model.padEnd(30)} enabled=${p.enabled} key=...${p.apiKey.slice(-6)}`);
  }
  console.log("\nbase URL(s):", baseUrls.join(", "));
  console.log("chosen API key: ...", apiKey.slice(-6), `(${keyCounts.get(apiKey)} of ${legacy.length} providers)`);
  console.log("\nnew failover order (set LLM_MODEL_IDS to this):");
  console.log("  " + chain.join(","));
  if (disabledModels.length) {
    console.log("\ndisabledModels (stays out of rotation):");
    console.log("  " + disabledModels.join(","));
  }
  console.log("\nLLM_BASE_URL  =" + baseUrls[0]);
  console.log("LLM_MODEL_IDS =" + chain.join(","));

  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to write the new shape.");
    await client.close();
    return;
  }

  await col.updateOne(
    { _id: "llm" as never },
    {
      $set: {
        apiKey,
        features: doc.features ?? {},
        disabledModels,
        migratedFromProviders: new Date(),
      },
      $unset: { providers: "" },
    }
  );

  const after = await col.findOne({ _id: "llm" as never });
  console.log("\n=== written ===");
  console.log(JSON.stringify({ ...after, _id: "llm" }, null, 1).slice(0, 900));

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
