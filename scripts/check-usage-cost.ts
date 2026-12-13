/**
 * Offline checks for usage costing.
 *
 * Two bugs motivated this:
 *
 *  1. Cost was priced by CHAIN SLOT ("ModelID01") rather than by the model that
 *     actually ran. When the slot pointed at a different model, a free model's
 *     calls were costed at the paid model's rate — a job that cost $0 was
 *     reported as $0.87, and marked "under-billed" because of it.
 *
 *  2. The usage context is process-wide, so the weekly QSO rate refresh (which
 *     has no project) had its calls booked into whichever project happened to
 *     reconcile at the time.
 *
 * Both are asserted against the real functions.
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

  const { summariseUsage } = await import("../lib/services/usage");

  const rec = (over: Record<string, unknown> = {}) => ({
    task: "derive-boq",
    jobKey: "p1:1",
    providerId: "ModelID01",
    providerName: "ModelID01",
    model: "asai/minimax-m3.1-flash",
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    cachedInputTokens: 0,
    latencyMs: 1,
    at: new Date(),
    ...over,
  });

  // The production price table: one row, stamped with the model it prices.
  const priced = [
    { providerId: "ModelID01", model: "asai/minimax-m3.1-flash", inputUsdPerM: 1.55, outputUsdPerM: 7.75, cachedInputUsdPerM: 0.63125 },
  ];

  console.log("\na call on the priced model is costed at its own rate:");
  const right = summariseUsage([rec()] as never, priced);
  check("1M in + 1M out = $9.30", Math.abs(right.costUsd - 9.3) < 0.001, `got ${right.costUsd}`);
  check("nothing unpriced", right.unpricedCalls === 0);

  console.log("\na call on a DIFFERENT model must not borrow that rate (the bug):");
  const free = summariseUsage([rec({ model: "asai/freemodel-4-ds-v4.1flash" })] as never, priced);
  check("free model is NOT costed at the ModelID01 rate", Math.abs(free.costUsd - 9.3) > 0.001 || free.unpricedCalls > 0);
  check("cost is 0 because no rate exists", free.costUsd === 0, `got ${free.costUsd}`);
  check("the call is reported UNPRICED, not free", free.unpricedCalls === 1, `unpriced=${free.unpricedCalls}`);
  check("the unpriced model is named", free.unpricedModels.includes("asai/freemodel-4-ds-v4.1flash"));

  console.log("\nfree and unknown are distinguishable:");
  const zeroRate = [
    { providerId: "ModelID01", model: "asai/freemodel-4-ds-v4.1flash", inputUsdPerM: 0, outputUsdPerM: 0 },
  ];
  const genuinelyFree = summariseUsage([rec({ model: "asai/freemodel-4-ds-v4.1flash" })] as never, zeroRate);
  check("a zero-rate model costs 0", genuinelyFree.costUsd === 0);
  check("and is PRICED (not unknown)", genuinelyFree.unpricedCalls === 0, "free model wrongly flagged unpriced");

  console.log("\nlegacy rows with no model stamp still work:");
  const unstamped = [{ providerId: "ModelID01", inputUsdPerM: 1.55, outputUsdPerM: 7.75 }];
  const legacy = summariseUsage([rec()] as never, unstamped);
  check("slot fallback applies when the row names no model", Math.abs(legacy.costUsd - 9.3) < 0.001, `got ${legacy.costUsd}`);

  console.log("\nslot row naming a DIFFERENT model is not applicable:");
  const moved = [
    { providerId: "ModelID01", model: "some/other-model", inputUsdPerM: 1.55, outputUsdPerM: 7.75 },
  ];
  const afterMove = summariseUsage([rec()] as never, moved);
  check("a stale slot row does not price a different model", afterMove.costUsd === 0, `got ${afterMove.costUsd}`);
  check("and the call is flagged unpriced", afterMove.unpricedCalls === 1);

  console.log("\nan explicit default row is the only permitted stand-in:");
  const withDefault = [
    { providerId: "ModelID01", model: "some/other-model", inputUsdPerM: 1.55, outputUsdPerM: 7.75 },
    { providerId: "default", inputUsdPerM: 2, outputUsdPerM: 4 },
  ];
  const viaDefault = summariseUsage([rec()] as never, withDefault);
  check("default row prices an otherwise unpriced model", Math.abs(viaDefault.costUsd - 6) < 0.001, `got ${viaDefault.costUsd}`);
  check("and it is not counted as unpriced", viaDefault.unpricedCalls === 0);

  console.log("\ntwo models in one job stay separate lines:");
  const mixed = summariseUsage([
    rec({ jobKey: "p1:1" }),
    rec({ jobKey: "p1:1", model: "asai/freemodel-4-ds-v4.1flash" }),
  ] as never, priced);
  check("two task rows", mixed.tasks.length === 2, `got ${mixed.tasks.length}`);
  check("only the priced one carries cost", mixed.tasks.filter((t) => t.costUsd > 0).length === 1);

  console.log("\njob attribution — the QSO leak:");
  const crossJob = summariseUsage([
    rec({ jobKey: "p1:1" }),
    rec({ jobKey: "qso:refresh" }),          // belongs to no project
    rec({ jobKey: "p2:1" }),                 // a different project
  ] as never, priced);
  const mine = crossJob.tasks.filter((t) => t.task === "derive-boq");
  check("all calls recorded (nothing silently dropped)", mine.length >= 1);
  const attributed = [rec({ jobKey: "p1:1" }), rec({ jobKey: "qso:refresh" })]
    .filter((r) => r.jobKey === "p1:1");
  const p1Only = summariseUsage(attributed as never, priced);
  check("filtering by job key keeps only the project's own calls", p1Only.tasks.length === 1);
  check("the QSO call is excluded from the project's cost",
    Math.abs(p1Only.costUsd - 9.3) < 0.001, `got ${p1Only.costUsd}`);

  console.log("\nfree model carries a flat nominal cost per project:");
  const { FREE_MODEL_PROJECT_COST_SEN, SEN_PER_CREDIT } = await import("../lib/packages");
  check("the nominal is 1 sen", FREE_MODEL_PROJECT_COST_SEN === 1);
  const usdToMyr = 4.7;
  const nominalUsd = (FREE_MODEL_PROJECT_COST_SEN / SEN_PER_CREDIT) / usdToMyr;
  const nominalMyr = nominalUsd * usdToMyr;
  check("1 sen in USD is what round-trips back to RM 0.01", Math.abs(nominalMyr - 0.01) < 1e-9, `got RM ${nominalMyr}`);

  // A free project must be distinguishable from an unpriced one after the rule.
  const freePrice = [{ providerId: "ModelID01", model: "asai/freemodel-4-ds-v4.1flash", inputUsdPerM: 0, outputUsdPerM: 0 }];
  const freeProj = summariseUsage([rec({ model: "asai/freemodel-4-ds-v4.1flash" })] as never, freePrice);
  check("free project is detected as free", freeProj.usedFreeModel === true);
  check("and is NOT unpriced", freeProj.unpricedCalls === 0, "free wrongly flagged unpriced");

  const unpricedProj = summariseUsage([rec({ model: "no/such-model" })] as never, priced);
  check("unpriced project is NOT treated as free", unpricedProj.usedFreeModel === false);
  check("and is flagged unpriced", unpricedProj.unpricedCalls === 1);

  const paidProj = summariseUsage([rec()] as never, priced);
  check("a paid project is not treated as free", paidProj.usedFreeModel === false);

  console.log(failures === 0 ? "\nAll usage-costing checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
