/**
 * LLM chain checks — run with: npx tsx scripts/check-llm-chain.ts
 *
 * The failover chain is now ONE gateway with ONE key and MANY model ids, so
 * the things worth asserting are:
 *   - how the comma-separated LLM_MODEL_IDS variable is parsed,
 *   - how the chain-entry ids are numbered (ModelID01, ModelID02, …),
 *   - that the vision filter keeps the right models.
 *
 * These are pure functions, so no database and no network are involved.
 */
import { parseModelIds, modelChainId, filterChain, type ModelConfig } from "../lib/services/llm/settings";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures++;
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

/* ---- parsing the Railway variable ---- */
check("unset variable yields no models", parseModelIds(undefined), []);
check("empty variable yields no models", parseModelIds(""), []);
check("single id", parseModelIds("asai/minimax-m3.1-flash"), ["asai/minimax-m3.1-flash"]);
check("three ids, in order", parseModelIds("a,b,c"), ["a", "b", "c"]);
check("whitespace is trimmed", parseModelIds(" a , b , c "), ["a", "b", "c"]);
check("empty entries are dropped", parseModelIds("a,,b,"), ["a", "b"]);
check("order is preserved (failover order)", parseModelIds("z,y,x"), ["z", "y", "x"]);

/* ---- chain entry ids ---- */
check("first entry is ModelID01", modelChainId(0), "ModelID01");
check("second entry is ModelID02", modelChainId(1), "ModelID02");
check("ninth entry is ModelID09", modelChainId(8), "ModelID09");
check("tenth entry is ModelID10", modelChainId(9), "ModelID10");
check("ids are zero-padded to two digits", modelChainId(0), "ModelID01");
check("two-digit ids stay two digits at 10", modelChainId(9), "ModelID10");
check("a three-digit index still works", modelChainId(99), "ModelID100");

/* ---- the vision filter ---- */
const chain: ModelConfig[] = [
  { id: "ModelID01", model: "text-only", vision: false, enabled: true },
  { id: "ModelID02", model: "sees-images", vision: true, enabled: true },
  { id: "ModelID03", model: "switched-off", vision: true, enabled: false },
];

check("the full chain keeps every enabled model", filterChain(chain).map((m) => m.id), [
  "ModelID01",
  "ModelID02",
]);
check("the vision filter keeps only vision-capable models", filterChain(chain, true).map((m) => m.id), [
  "ModelID02",
]);
check("a model out of rotation never enters the chain", filterChain(chain).some((m) => m.enabled === false), false);
check("order is the failover order", filterChain(chain).map((m) => m.model), ["text-only", "sees-images"]);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll LLM chain checks passed.");
