/**
 * Touch 'n Go / DuitNow QR — unique-amount matching by DISCOUNT.
 *
 * A TNG eWallet notification tells us an amount arrived, not who sent it or
 * which order it was for. Matching on the base price alone therefore collides:
 * two customers topping up RM 50.00 at the same time produce two identical
 * notifications and we cannot tell which order either belongs to.
 *
 * The fix is to give each pending checkout its own distinct payable amount, by
 * knocking a small amount OFF the price:
 *
 *   base RM 10.00 - 25 sen discount  ->  customer pays exactly RM 9.75
 *
 * The notification carries RM 9.75, which identifies the order uniquely. Up to
 * 99 checkouts for the same base price can be open at once without colliding;
 * the 100th is refused with a retry hint rather than being allowed to create an
 * ambiguous match.
 *
 * The discount NEVER exceeds the base price, so PERSIS never charges a customer
 * more than the listed amount. The customer still receives the full credits for
 * the top-up they chose (a discounted RM 10 top-up still grants 10 credits); the
 * discount is absorbed by PERSIS, not passed on.
 *
 * Cross-denomination safety: top-up prices are RM 10 apart and discounts are at
 * most 99 sen, so a discounted amount for one denomination can never equal the
 * amount for another.
 *
 * All arithmetic is integer sen.
 */

/** The discount slots available for one base price: 1..99 sen. */
export const DISCOUNT_MIN_SEN = 1;
export const DISCOUNT_MAX_SEN = 99;
export const DISCOUNT_SLOTS = DISCOUNT_MAX_SEN - DISCOUNT_MIN_SEN + 1;

export interface DiscountCandidate {
  /** The base price being topped up, in sen. */
  baseSen: number;
  /** The discount already taken by another open order, if any. */
  discountSen?: number | null;
}

/**
 * Choose the lowest free discount for a base price.
 *
 * Deterministic on purpose: the same set of taken discounts always yields the
 * same pick, so the allocation is reproducible in a test and a retry is stable.
 * Returns null when all 99 slots are busy — the caller should refuse the new
 * checkout with a retry hint instead of creating an ambiguous amount.
 */
export function allocateDiscount(baseSen: number, open: DiscountCandidate[]): number | null {
  if (!Number.isInteger(baseSen) || baseSen <= 0) return null;
  const taken = new Set<number>();
  for (const c of open) {
    if (c.baseSen !== baseSen) continue;
    if (typeof c.discountSen !== "number") continue;
    if (c.discountSen >= DISCOUNT_MIN_SEN && c.discountSen <= DISCOUNT_MAX_SEN) {
      taken.add(c.discountSen);
    }
  }
  for (let slot = DISCOUNT_MIN_SEN; slot <= DISCOUNT_MAX_SEN; slot++) {
    if (!taken.has(slot)) {
      // Never discount the price to zero or below, however small the top-up.
      if (baseSen - slot <= 0) return null;
      return slot;
    }
  }
  return null;
}

/** The amount the customer must transfer: the base price less the discount. */
export function payableSen(baseSen: number, discountSen: number): number {
  const payable = baseSen - discountSen;
  // Guard rather than trust: a misconfigured discount must never make the
  // customer's payable amount negative or zero.
  return payable > 0 ? payable : baseSen;
}

/** "9.75" — the exact figure to show on the checkout screen. */
export function payableMyr(baseSen: number, discountSen: number): string {
  return (payableSen(baseSen, discountSen) / 100).toFixed(2);
}

/** "0.25" — the discount to show the customer. */
export function discountMyr(discountSen: number): string {
  return (discountSen / 100).toFixed(2);
}

/**
 * How long a checkout holds its amount before the slot is released.
 *
 * A slot held by an abandoned checkout blocks that amount for everyone else,
 * so the window is deliberately short. Ten minutes is long enough to scan a QR
 * and approve a transfer in the wallet app, and short enough that abandoned
 * carts churn through the 99 slots rather than exhausting them.
 */
export const CHECKOUT_TTL_MS = 10 * 60 * 1000;

/** The instant a checkout created now stops holding its slot. */
export function checkoutExpiresAt(now: Date = new Date()): Date {
  return new Date(now.getTime() + CHECKOUT_TTL_MS);
}

/**
 * Whether a pending payment still holds its discount slot.
 *
 * A payment past its expiry no longer blocks the slot even if the sweeper has
 * not yet flipped its status, so a stalled sweep cannot starve the allocator.
 */
export function holdsSlot(
  payment: { status: string; discountSen?: number | null; expiresAt?: Date | null },
  now: Date = new Date()
): boolean {
  if (payment.status !== "qr_presented" && payment.status !== "initiated") return false;
  if (typeof payment.discountSen !== "number") return false;
  if (payment.expiresAt && payment.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

/**
 * Pick a random discount for a base price, without a reservation.
 *
 * For rails where the amount is set BY THE SYSTEM and carried in the order
 * (TNGD web acquiring), there is no amount-matching to defend against, so no
 * slot uniqueness is needed — only a random discount the customer never pays
 * more than the listed price by.
 *
 * `random` is injectable so the behaviour is testable; production passes
 * Math.random.
 */
export function randomDiscountSen(baseSen: number, random: () => number = Math.random): number {
  if (!Number.isInteger(baseSen) || baseSen <= 0) return 0;
  // Never discount to zero or below, and never above the cap.
  const maxDiscount = Math.min(DISCOUNT_MAX_SEN, baseSen - 1);
  if (maxDiscount < DISCOUNT_MIN_SEN) return 0;
  return DISCOUNT_MIN_SEN + Math.floor(random() * maxDiscount);
}

/**
 * Match an incoming transfer amount to a pending payment.
 *
 * The notification gives amounts only, so the match is on the exact payable
 * figure. Returns the single match, `ambiguous` when two open payments happen
 * to share an amount (which the allocator is meant to prevent — this is the
 * guard for the case it did), and `none` when nothing matches.
 */
export function matchByAmount<T extends { amount: number; payableSen?: number | null }>(
  amountSen: number,
  pending: T[]
): { kind: "one"; payment: T } | { kind: "ambiguous"; candidates: T[] } | { kind: "none" } {
  const hits = pending.filter((p) => {
    const expected = typeof p.payableSen === "number" ? p.payableSen : p.amount;
    return expected === amountSen;
  });
  if (hits.length === 1) return { kind: "one", payment: hits[0] };
  if (hits.length > 1) return { kind: "ambiguous", candidates: hits };
  return { kind: "none" };
}
