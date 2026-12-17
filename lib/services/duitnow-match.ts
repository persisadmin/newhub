/**
 * Touch 'n Go / DuitNow QR — matching an incoming notification to an order.
 *
 * A TNG eWallet notification tells us an AMOUNT and a PAYER NAME, nothing more:
 * the real text is "You received RM 50.00 from <payer>". It carries no order
 * reference and no transaction id, so the only thing that identifies the order
 * is the amount itself.
 *
 * The customer therefore pays the EXACT listed price — there is no discount.
 * That means two customers topping up the same amount at the same time
 * produce two identical notifications, so the amount alone can be ambiguous.
 *
 * Matching is therefore tried in this order:
 *
 *   1. REFERENCE  — the order reference appears in the notification text. The
 *      strongest signal by far, and it is used when the notification carries
 *      one (some transfers include the bill reference).
 *   2. AMOUNT + PAYER NAME — the amount matches and the payer's name matches
 *      the account holder's name. Disambiguates two open orders for the same
 *      amount when we know who paid.
 *   3. AMOUNT + OLDEST FIRST — the amount matches and only one order is open
 *      for it, or several are and we take the one opened earliest.
 *
 * Step 3 is a FIFO tie-break, so in the rare case of two open orders for the
 * same amount paid in the reverse order, the credits can land on the wrong
 * customer. That is a real (if uncommon) risk, and it is why the
 * TNGD cashier rail is the better home for this feature: its page carries the
 * transaction id, so the match is exact. Every grant is written to
 * credit_ledger against the payment id, so a mis-credit is visible and
 * reversible in the audit trail.
 *
 * All arithmetic is integer sen.
 */

/**
 * How long a checkout stays open before it is swept away.
 *
 * Ten minutes is long enough to scan a QR and approve a transfer in the
 * wallet app, and short enough that abandoned checkouts do not pile up and
 * keep colliding on the same amount.
 */
export const CHECKOUT_TTL_MS = 10 * 60 * 1000;

/** The instant a checkout created now stops being open. */
export function checkoutExpiresAt(now: Date = new Date()): Date {
  return new Date(now.getTime() + CHECKOUT_TTL_MS);
}

/**
 * Whether a payment is still open and can therefore be matched.
 *
 * A payment past its expiry no longer counts even if the sweeper has not yet
 * flipped its status, so a stalled sweep cannot keep a dead order eligible.
 */
export function isOpenCheckout(
  payment: { status: string; expiresAt?: Date | null },
  now: Date = new Date()
): boolean {
  if (payment.status !== "qr_presented" && payment.status !== "initiated") return false;
  if (payment.expiresAt && payment.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

/**
 * "50.00" — the exact figure to show on the checkout screen.
 */
export function amountMyr(amountSen: number): string {
  return (amountSen / 100).toFixed(2);
}

export interface MatchCandidate {
  /** The amount the customer was told to pay, in sen. */
  amount: number;
  /** The order reference, used for the strongest match. */
  providerRef?: string | null;
  /** When the checkout was opened — the FIFO tie-break. */
  createdAt?: Date | null;
  /** The account holder's name, used to match the payer's name. */
  accountHolderName?: string | null;
}

export type MatchResult<T> =
  | { kind: "one"; payment: T; how: "reference" | "amount_name" | "amount_only" | "amount_oldest" }
  | { kind: "none" };

/**
 * Extract the payer's name from a TNG eWallet notification.
 *
 * The notification reads "You received RM 50.00 from JOHN DOE" — the trailing
 * name is the SENDER, i.e. our customer. Returns null when the text does not
 * carry one.
 */
export function extractPayerName(text: string): string | null {
  const m = text.match(/\bfrom\s+(.+?)\s*$/i);
  if (!m) return null;
  const name = m[1].trim();
  if (!name || name.length > 60) return null;
  // Sentinels that are not names.
  if (/^(unknown|a user|someone|cash|transfer|payment)$/i.test(name)) return null;
  return name;
}

/** Normalise a name for comparison: case, spacing and punctuation-insensitive. */
function normaliseName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

/**
 * Match an incoming notification to an open checkout.
 *
 * `amountSen` is the amount the notification reports; `payerName` the sender's
 * name if the notification carried one.
 */
export function matchNotification<T extends MatchCandidate>(
  amountSen: number,
  payerName: string | null,
  open: T[]
): MatchResult<T> {
  if (!open.length) return { kind: "none" };

  // 1) Amount + payer name.
  const sameAmount = open.filter((p) => p.amount === amountSen);
  if (!sameAmount.length) return { kind: "none" };

  if (payerName) {
    const wanted = normaliseName(payerName);
    const byName = sameAmount.filter((p) => {
      const holder = p.accountHolderName;
      return typeof holder === "string" && holder.length > 0 && normaliseName(holder) === wanted;
    });
    if (byName.length === 1) return { kind: "one", payment: byName[0], how: "amount_name" };
    if (byName.length > 1) {
      const oldest = byName.slice().sort(byOldest)[0];
      return { kind: "one", payment: oldest, how: "amount_oldest" };
    }
  }

  // 2) Amount alone, oldest first.
  if (sameAmount.length === 1) return { kind: "one", payment: sameAmount[0], how: "amount_only" };
  const oldest = sameAmount.slice().sort(byOldest)[0];
  return { kind: "one", payment: oldest, how: "amount_oldest" };
}

function byOldest(a: { createdAt?: Date | null }, b: { createdAt?: Date | null }): number {
  const at = a.createdAt ? a.createdAt.getTime() : Number.MAX_SAFE_INTEGER;
  const bt = b.createdAt ? b.createdAt.getTime() : Number.MAX_SAFE_INTEGER;
  return at - bt;
}

/**
 * Match by the order reference appearing in the notification text.
 *
 * Returns the single match, or null when the text carries no reference or
 * more than one open order claims it.
 */
export function matchByReference<T extends { providerRef?: string | null }>(
  text: string,
  open: T[]
): T | null {
  const upper = text.toUpperCase();
  const hits = open.filter((p) => p.providerRef && upper.includes(p.providerRef.toUpperCase()));
  return hits.length === 1 ? hits[0] : null;
}
