/**
 * Charge-decision checks for resuming a paid document.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-charge-rules.ts
 *
 * The bug this guards against: a lump-sum tender charged on the first run, Gate 1
 * stops it awaiting the "derive provisional BOQ" choice, and the resume charged
 * the same document a second time. The decision is now a pure function so the
 * rules can be asserted instead of reasoned about.
 */
import { decideCharge, type ChargeInput } from "../lib/services/charge-decision";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures++;
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

const base: ChargeInput = {
  isAdmin: false,
  alreadyPaidDocumentId: "doc1",
  documentId: "doc1",
  lastJobStatus: "awaiting_choice",
  freeRetryUsed: false,
  walletCredits: 10,
  balance: 100,
  compApplies: false,
};

/* ---- the bug being fixed ---- */
check("resume after Gate-1 stop is free", decideCharge(base).reason, "already_paid");
check("resume charges 0 credits", decideCharge(base).walletCredits, 0);
check("resume is always allowed", decideCharge({ ...base, balance: 0, walletCredits: 10 }).allowed, true);
check("resume ignores an empty wallet", decideCharge({ ...base, balance: 0 }).reason, "already_paid");

/* ---- a paid flag for a DIFFERENT document must not discount this one ---- */
check("other document is not free", decideCharge({ ...base, documentId: "doc2" }).reason !== "already_paid", true);

/* ---- normal, unpaid path ---- */
check("fresh run charges the wallet", decideCharge({ ...base, alreadyPaidDocumentId: null }).walletCredits, 10);
check("fresh run refused when balance is short", decideCharge({ ...base, alreadyPaidDocumentId: null, balance: 5 }).allowed, false);
check("fresh run allowed at exact balance", decideCharge({ ...base, alreadyPaidDocumentId: null, balance: 10 }).allowed, true);

/* ---- comp credit covering the whole project ---- */
check(
  "comp-covered run charges nothing",
  decideCharge({ ...base, alreadyPaidDocumentId: null, compApplies: true, walletCredits: 0, balance: 0 }).reason,
  "comp_credit"
);

/* ---- free retry after a genuine failure ---- */
check(
  "failed job + retry unused is free",
  decideCharge({ ...base, alreadyPaidDocumentId: null, lastJobStatus: "failed", freeRetryUsed: false }).reason,
  "free_retry"
);
check(
  "second retry is charged",
  decideCharge({ ...base, alreadyPaidDocumentId: null, lastJobStatus: "failed", freeRetryUsed: true }).reason,
  "wallet"
);

/* ---- admins bypass ---- */
check("admin is not charged", decideCharge({ ...base, isAdmin: true, alreadyPaidDocumentId: null }).reason, "admin");

/* ---- ordering: already-paid beats free-retry beats wallet ---- */
check(
  "already-paid wins over a failed last job",
  decideCharge({ ...base, lastJobStatus: "failed", freeRetryUsed: false }).reason,
  "already_paid"
);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll charge-decision checks passed.");
