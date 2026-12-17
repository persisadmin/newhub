/**
 * Tests for the DuitNow notification matcher.
 *
 * The customer now pays the EXACT listed price, so the amount alone can be
 * shared by two open orders. These assertions pin the tie-break order:
 * reference -> amount+name -> amount+oldest.
 */
import {
  checkoutExpiresAt,
  isOpenCheckout,
  extractPayerName,
  matchByReference,
  matchNotification,
  CHECKOUT_TTL_MS,
} from "../lib/services/duitnow-match";

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string, extra = "") {
  if (cond) { pass++; console.log(`  ok   ${label}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? " — " + extra : ""}`); }
}

console.log("duitnow-match: checkout expiry");
{
  const now = new Date("2026-12-17T10:00:00Z");
  const exp = checkoutExpiresAt(now);
  check(exp.getTime() - now.getTime() === CHECKOUT_TTL_MS, "a checkout lives for 10 minutes");
  check(isOpenCheckout({ status: "qr_presented", expiresAt: exp }, now), "a fresh checkout is open");
  check(!isOpenCheckout({ status: "qr_presented", expiresAt: new Date(now.getTime() - 1) }, now),
    "an expired checkout is not open");
  check(!isOpenCheckout({ status: "verified", expiresAt: exp }, now), "a verified checkout is not open");
  check(isOpenCheckout({ status: "qr_presented" }, now), "a checkout with no expiry stays open");
}

console.log("\nduitnow-match: payer name extraction");
{
  check(extractPayerName("You received RM 9.99 from TEST") === "TEST", "reads the sender name");
  check(extractPayerName("You received RM 50.00 from JOHN DOE") === "JOHN DOE", "reads a two-word name");
  check(extractPayerName("You received RM 50.00") === null, "no name when absent");
  check(extractPayerName("You received RM 50.00 from Unknown") === null, "ignores the sentinel 'Unknown'");
  check(extractPayerName("You received RM 50.00 from a user") === null, "ignores the sentinel 'a user'");
}

console.log("\nduitnow-match: matching");
{
  const t1 = new Date("2026-12-17T10:00:00Z");
  const t2 = new Date("2026-12-17T10:05:00Z");
  const one = { amount: 5000, providerRef: "PSAAAA1111", createdAt: t1, accountHolderName: "JOHN DOE" };
  const two = { amount: 5000, providerRef: "PSBBBB2222", createdAt: t2, accountHolderName: "JANE ROE" };

  // A single open order for the amount.
  const m1 = matchNotification(5000, null, [one]);
  check(m1.kind === "one" && m1.payment === one && m1.how === "amount_only", "one open order matches by amount");

  // Two open orders, the name disambiguates.
  const m2 = matchNotification(5000, "JANE ROE", [one, two]);
  check(m2.kind === "one" && m2.payment === two && m2.how === "amount_name", "the payer's name picks the right order");

  // The name is matched case- and punctuation-insensitively.
  const m3 = matchNotification(5000, "john doe", [one, two]);
  check(m3.kind === "one" && m3.payment === one, "the name match ignores case");

  // No name, two orders: the OLDEST wins.
  const m4 = matchNotification(5000, null, [two, one]);
  check(m4.kind === "one" && m4.payment === one && m4.how === "amount_oldest", "without a name the oldest order wins");

  // A different amount matches nothing.
  const m5 = matchNotification(2500, null, [one, two]);
  check(m5.kind === "none", "a different amount matches nothing");

  // An unknown name falls back to oldest.
  const m6 = matchNotification(5000, "SOMEONE ELSE", [one, two]);
  check(m6.kind === "one" && m6.payment === one, "an unknown name falls back to the oldest order");

  // No open orders at all.
  check(matchNotification(5000, null, []).kind === "none", "no open orders matches nothing");
}

console.log("\nduitnow-match: reference matching");
{
  const a = { providerRef: "PSAAAA1111" };
  const b = { providerRef: "PSBBBB2222" };
  check(matchByReference("You received RM 50.00 ref PSAAAA1111", [a, b]) === a, "the reference finds its order");
  check(matchByReference("You received RM 50.00", [a, b]) === null, "no reference means no match");
  check(matchByReference("You received RM 50.00", []) === null, "no open orders means no match");
  // Two orders claiming the same reference is ambiguous -> no match.
  check(matchByReference("PSAAAA1111", [a, { providerRef: "PSAAAA1111" }]) === null,
    "a duplicated reference is ambiguous");
}

console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
