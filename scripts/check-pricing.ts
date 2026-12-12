/**
 * Pricing arithmetic checks — run with: npx tsx scripts/check-pricing.ts
 *
 * These are the money rules, so they are worth asserting rather than eyeballing:
 * the 10-credit floor, the multiples-of-5 rounding, the comp credit split, and
 * the top-up denominations. No test framework in this repo yet, so this is a
 * plain script that exits non-zero on failure and can be wired into CI later.
 */
import {
  applyMinimumProjectCost, splitProjectCharge, creditsToSen, senToCredits,
  roundUpToCreditStep,
  TOP_UP_OPTIONS, TOP_UP_BY_KEY, COMP_CREDIT_SEN, PROJECT_MIN_CHARGE_SEN,
  MIN_BALANCE_TO_PROCESS, CREDIT_ROUNDING_STEP, isTopUpKey,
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

/* ---- the floor and the rounding ---- */
check("floor: tiny doc raised to 10 credits", applyMinimumProjectCost(1).credits, 10);
check("floor: exact 10 untouched", applyMinimumProjectCost(10).credits, 10);
check("rounding: 21.4 credits rounds up to 25", applyMinimumProjectCost(21.4).credits, 25);
check("rounding: 21.40 credits rounds up to 25", applyMinimumProjectCost(21.4).credits, 25);
check("rounding: 37 credits rounds up to 40", applyMinimumProjectCost(37).credits, 40);
check("rounding: 37.01 credits rounds up to 40", applyMinimumProjectCost(37.01).credits, 40);
check("rounding: 40 stays 40 (already on the grid)", applyMinimumProjectCost(40).credits, 40);
check("rounding: 10.1 rounds up to 15", applyMinimumProjectCost(10.1).credits, 15);
check("rounding: 15 stays 15", applyMinimumProjectCost(15).credits, 15);
check("rounding: 15.01 rounds up to 20", applyMinimumProjectCost(15.01).credits, 20);
check("rounding: floor of 10 is not pushed to 15", applyMinimumProjectCost(0.1).credits, 10);
check("rounding: no ceiling on a large doc", applyMinimumProjectCost(213).credits, 215);
check("21.3 credits = RM21.30", creditsToSen(21.3), 2130);

/* ---- the rounding helper on its own ---- */
check("roundUpToCreditStep: 21.4 -> 25", roundUpToCreditStep(21.4), 25);
check("roundUpToCreditStep: 37 -> 40", roundUpToCreditStep(37), 40);
check("roundUpToCreditStep: 0 -> 5 (never below a step)", roundUpToCreditStep(0), 5);
check("roundUpToCreditStep: 5 stays 5", roundUpToCreditStep(5), 5);
check("roundUpToCreditStep: 12 -> 15", roundUpToCreditStep(12), 15);

/* ---- every charge is a whole multiple of the step, at any size ---- */
for (const raw of [0, 0.1, 1, 9.99, 10, 10.01, 21.4, 37, 44.9, 100, 213.7, 1000.5]) {
  const c = applyMinimumProjectCost(raw).credits;
  if (c < MIN_BALANCE_TO_PROCESS || c % CREDIT_ROUNDING_STEP !== 0 || c < raw - 1e-9) {
    failures++;
    console.error(`FAIL charge grid: raw=${raw} -> ${c}`);
  }
}
console.log("ok   every charge is >= the floor, a multiple of 5, and never below the estimate");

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
