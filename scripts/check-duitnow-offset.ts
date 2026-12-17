/**
 * Assertions for the Touch 'n Go / DuitNow QR discount allocator.
 *
 * The invariant that matters most: the customer is NEVER charged more than the
 * listed top-up price. Kryznet does the opposite (it ADDS an offset as a fee);
 * PERSIS SUBTRACTS a discount, so this script exists to prove the sign never
 * flips and the payable amount never exceeds the base.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-duitnow-offset.ts
 */
import {
  DISCOUNT_SLOTS,
  allocateDiscount,
  checkoutExpiresAt,
  discountMyr,
  holdsSlot,
  matchByAmount,
  payableMyr,
  payableSen,
  randomDiscountSen,
  CHECKOUT_TTL_MS,
} from "../lib/services/duitnow-offset";
import { TOP_UP_OPTIONS } from "../lib/packages";

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("duitnow-offset: allocation");

// ---- allocation basics -------------------------------------------------------
check("first checkout takes the smallest discount", allocateDiscount(1000, []) === 1);
check(
  "taken slots are skipped",
  allocateDiscount(1000, [{ baseSen: 1000, discountSen: 1 }, { baseSen: 1000, discountSen: 2 }]) === 3
);
check(
  "a different base price does not consume this base's slots",
  allocateDiscount(1000, [{ baseSen: 2000, discountSen: 1 }]) === 1
);
check("all 99 slots can be allocated", DISCOUNT_SLOTS === 99);

// Fill every slot and confirm the 100th is refused rather than duplicating.
const all = Array.from({ length: 99 }, (_, i) => ({ baseSen: 1000, discountSen: i + 1 }));
check("a full board is refused (no ambiguous amount)", allocateDiscount(1000, all) === null);

// ---- THE headline invariant: never charge more than the listed price --------
console.log("\nduitnow-offset: never more than the listed price");
for (const opt of TOP_UP_OPTIONS) {
  const base = opt.price;
  // worst case across every slot the allocator can hand out
  let worstPayable = 0;
  for (let slot = 1; slot <= 99; slot++) {
    const payable = payableSen(base, slot);
    worstPayable = Math.max(worstPayable, payable);
    if (payable > base) {
      failures++;
      console.log(`  FAIL ${opt.key}: slot ${slot} payable ${payable} > base ${base}`);
    }
    if (payable <= 0) {
      failures++;
      console.log(`  FAIL ${opt.key}: slot ${slot} payable ${payable} is not positive`);
    }
  }
  check(`${opt.key} (RM${(base / 100).toFixed(2)}): payable never exceeds base`, worstPayable <= base);
}

// The worked example from the brief: RM 10 top-up, 25 sen discount -> RM 9.75.
check("RM10 with a 25 sen discount pays RM 9.75", payableMyr(1000, 25) === "9.75");
check("the discount reads as 0.25", discountMyr(25) === "0.25");
check("payableSen(1000, 25) === 975", payableSen(1000, 25) === 975);

// ---- cross-denomination safety ---------------------------------------------
// Prices are RM 10 apart and discounts are <= 99 sen, so a discounted amount for
// one denomination can never collide with another denomination's amount.
console.log("\nduitnow-offset: cross-denomination safety");
{
  const amounts = new Map<number, string>();
  let collision = false;
  for (const opt of TOP_UP_OPTIONS) {
    for (let slot = 1; slot <= 99; slot++) {
      const amount = payableSen(opt.price, slot);
      const other = amounts.get(amount);
      if (other && other !== opt.key) {
        collision = true;
        console.log(`  FAIL RM${(amount / 100).toFixed(2)} reachable from both ${other} and ${opt.key}`);
      }
      amounts.set(amount, opt.key);
    }
  }
  check("no payable amount is reachable from two denominations", !collision);
}

// ---- slot expiry ------------------------------------------------------------
console.log("\nduitnow-offset: slot expiry");
{
  const now = new Date("2026-12-15T10:00:00Z");
  const exp = checkoutExpiresAt(now);
  check("expiry is CHECKOUT_TTL_MS ahead", exp.getTime() - now.getTime() === CHECKOUT_TTL_MS);
  check("a pending payment inside its window holds its slot",
    holdsSlot({ status: "qr_presented", discountSen: 5, expiresAt: exp },
      new Date(now.getTime() + 1000)));
  check("a pending payment past its window releases its slot",
    !holdsSlot({ status: "qr_presented", discountSen: 5, expiresAt: exp },
      new Date(exp.getTime() + 1000)));
  check("a verified payment holds no slot",
    !holdsSlot({ status: "verified", discountSen: 5, expiresAt: exp }, now));
  check("a payment with no discount holds no slot",
    !holdsSlot({ status: "qr_presented", expiresAt: exp }, now));
}

// ---- amount matching --------------------------------------------------------
console.log("\nduitnow-offset: amount matching");
{
  const pending = [
    { amount: 975, payableSen: 975 },
    { amount: 999, payableSen: 999 },
  ];
  const one = matchByAmount(975, pending);
  check("an exact amount matches one payment", one.kind === "one" && one.payment.payableSen === 975);

  const none = matchByAmount(500, pending);
  check("an unknown amount matches nothing", none.kind === "none");

  const ambiguous = matchByAmount(975, [
    { amount: 975, payableSen: 975 },
    { amount: 975, payableSen: 975 },
  ]);
  check("two payments sharing an amount are reported ambiguous", ambiguous.kind === "ambiguous");

  // Legacy rows have no payableSen — the base amount is the fallback.
  const legacy = matchByAmount(5000, [{ amount: 5000 }]);
  check("a legacy row without payableSen matches on amount", legacy.kind === "one");
}

// ---- determinism ------------------------------------------------------------
console.log("\nduitnow-offset: determinism");
{
  const open = [{ baseSen: 1000, discountSen: 3 }, { baseSen: 1000, discountSen: 7 }];
  const a = allocateDiscount(1000, open);
  const b = allocateDiscount(1000, [...open].reverse());
  check("allocation is independent of the order of open rows", a === b && a === 1);
}

console.log("\nduitnow-offset: random discount (system-set-amount rails)");
{
  // The TNGD rail carries the amount inside the order, so there is no
  // amount-matching to defend against and no slot reservation is needed. It
  // still needs the same guarantee: never charge above the listed price.
  const zero = randomDiscountSen(1000, () => 0);
  const justUnder = randomDiscountSen(1000, () => 0.999999);
  check("discount is at least 1 sen", zero === 1, String(zero));
  check("discount never exceeds 99 sen", justUnder <= 99, String(justUnder));
  check("discount never exceeds the base minus 1", justUnder < 1000);

  // Across many draws, the payable must never exceed the base and never be
  // non-positive.
  let worst = 0;
  let bad = 0;
  for (let i = 0; i < 5000; i++) {
    const d = randomDiscountSen(1000 + (i % 100) * 100);
    const payable = payableSen(1000 + (i % 100) * 100, d);
    if (payable > 1000 + (i % 100) * 100) bad++;
    if (payable <= 0) bad++;
    worst = Math.max(worst, d);
  }
  check("5000 random draws never produce payable > base", bad === 0, `${bad} bad`);
  check("the random discount stays within the cap", worst <= 99, String(worst));

  // The floor: a base too small to discount yields no discount.
  check("a 1 sen base gets no discount", randomDiscountSen(1) === 0);
  check("a 2 sen base gets at most 1 sen", randomDiscountSen(2) <= 1);
}

console.log("");
if (failures > 0) {
  console.log(`${failures} assertion(s) FAILED`);
  process.exit(1);
}
console.log("all duitnow-offset assertions passed");
