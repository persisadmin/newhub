/**
 * Pricing arithmetic checks — run with: npx tsx scripts/check-pricing.ts
 *
 * These are the money rules, so they are worth asserting rather than eyeballing:
 * the RM 10 floor, the RM 10 comp credit split, and the top-up denominations.
 * No test framework in this repo yet, so this is a plain script that exits
 * non-zero on failure and can be wired into CI later.
 */
import {
  applyMinimumProjectCost, splitProjectCharge, creditsToSen, senToCredits,
  TOP_UP_OPTIONS, TOP_UP_BY_KEY, COMP_CREDIT_SEN, PROJECT_MIN_CHARGE_SEN,
  MIN_BALANCE_TO_PROCESS, isTopUpKey,
} from "../lib/packages";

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

/* ---- the floor ---- */
check("floor: tiny doc raised to RM10", applyMinimumProjectCost(1).credits, 10);
check("floor: exact RM10 untouched", applyMinimumProjectCost(10).credits, 10);
check("floor: large doc not capped", applyMinimumProjectCost(21.3).credits, 21.3);
check("floor: 21.3 credits = RM21.30", creditsToSen(21.3), 2130);

/* ---- sen/credit conversion ---- */
check("sen→credits: 1000sen is 10 credits", senToCredits(1000), 10);
check("sen→credits: 2130sen is 21.3 credits", senToCredits(2130), 21.3);
check("credits→sen: 7.8 credits", creditsToSen(7.8), 780);

/* ---- comp credit split: qualifying 20-page PDF, RM10 project ---- */
check("comp: RM10 project fully covered", splitProjectCharge(1000, true), {
  totalSen: 1000, compAppliedSen: 1000, walletSen: 0, walletCredits: 0, covered: true,
});

/* ---- comp credit split: qualifying but expensive project ---- */
check("comp: RM21.30 project, RM10 from comp + 11.3 from wallet", splitProjectCharge(2130, true), {
  totalSen: 2130, compAppliedSen: 1000, walletSen: 1130, walletCredits: 11.3, covered: false,
});

/* ---- no comp credit: everything from wallet ---- */
check("no comp: RM10 from wallet", splitProjectCharge(1000, false), {
  totalSen: 1000, compAppliedSen: 0, walletSen: 1000, walletCredits: 10, covered: false,
});

/* ---- comp credit never exceeds its value ---- */
check("comp: never applies more than RM10 of a RM10 charge", splitProjectCharge(1000, true).compAppliedSen, COMP_CREDIT_SEN);
check("comp: never applies more than the charge itself", splitProjectCharge(500, true).compAppliedSen, 500);

/* ---- wallet can never go negative from a split ---- */
for (const total of [0, 1, 999, 1000, 1001, 50000]) {
  for (const comp of [true, false]) {
    const s = splitProjectCharge(total, comp);
    if (s.walletSen < 0 || s.compAppliedSen < 0 || s.compAppliedSen + s.walletSen !== total) {
      failures++;
      console.error(`FAIL split invariant total=${total} comp=${comp}`, s);
    }
  }
}
console.log("ok   split invariants hold for all sample sizes");

/* ---- the denominations ---- */
check("five top-ups offered", TOP_UP_OPTIONS.map((o) => o.price), [1000, 2000, 3000, 5000, 10000]);
check("1 credit per ringgit", TOP_UP_OPTIONS.map((o) => o.credits), [10, 20, 30, 50, 100]);
check("top-up lookup by key", TOP_UP_BY_KEY.topup50.credits, 50);
check("unknown top-up key rejected", isTopUpKey("topup15"), false);
check("known top-up key accepted", isTopUpKey("topup10"), true);

/* ---- constants that drive the UI copy ---- */
check("project floor is RM10", PROJECT_MIN_CHARGE_SEN, 1000);
check("min balance to process is 10 credits", MIN_BALANCE_TO_PROCESS, 10);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll pricing checks passed.");
