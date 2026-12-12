/**
 * Review-settlement rules.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-review-settle.ts
 *
 * Guards the bug where a project sat on "awaiting review" forever: reviewing an
 * item cleared its flag but nothing re-evaluated the project. The decision is
 * expressed here as a pure function so the rule is asserted, not assumed.
 */
import { shouldSettle, type SettleInput } from "../lib/services/review-settle";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else console.log(`ok   ${name}`);
}

const base: SettleInput = { status: "awaiting_review", running: false, flaggedCount: 0, totalRecords: 10 };

check("all flags cleared -> settle", shouldSettle(base), true);
check("still flagged -> stay", shouldSettle({ ...base, flaggedCount: 3 }), false);
check("pipeline running -> hands off", shouldSettle({ ...base, running: true }), false);
check("already completed -> no-op", shouldSettle({ ...base, status: "completed" }), false);
check("draft is never promoted", shouldSettle({ ...base, status: "draft" }), false);
check("archived is never promoted", shouldSettle({ ...base, status: "archived" }), false);
check("processing is never promoted", shouldSettle({ ...base, status: "processing" }), false);
check("no priced records at all -> stay", shouldSettle({ ...base, totalRecords: 0 }), false);
check("one record, clean -> settle", shouldSettle({ ...base, totalRecords: 1 }), true);

if (failures > 0) { console.error(`\n${failures} check(s) failed.`); process.exit(1); }
console.log("\nAll review-settle checks passed.");
