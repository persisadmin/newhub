/**
 * Wallet pricing — the single source of truth for how PERSIS is sold.
 *
 * There are no subscriptions, no tiers and no access windows. A customer holds
 * a credit balance (1 credit = RM 1) and pays per tender:
 *
 *   charge = roundUpTo5( max(size-derived estimate, 10 credits) )
 *
 * That is: the charge is never below 10 credits, and it is always a whole
 * multiple of 5 credits above that. A 21.4-credit estimate is charged as 25
 * credits; 37 becomes 40. There is no ceiling — a large tender simply costs
 * more, and the customer is shown the figure before confirming.
 *
 * Every account is created with a balance of 0 plus ONE complimentary credit
 * worth RM 10 — a single free tender, bundled at registration. The comp credit
 * is applied as money against the charge: a qualifying project (true PDF,
 * <= 20 pages) is fully covered by it, and an over-limit project uses it plus
 * the wallet for the shortfall.
 *
 * Pure data + arithmetic, no server imports, so client components (settings,
 * landing pages) and server services alike can use it.
 *
 * Money is in sen (MYR cents) throughout.
 */

/** 1 credit = RM 1.00 = 100 sen. Kept explicit because it is used everywhere. */
export const SEN_PER_CREDIT = 100;

/** The least any one project can be charged, whatever its size. */
export const PROJECT_MIN_CHARGE_SEN = 1000; // RM 10.00

/**
 * Every charge above the floor is a whole multiple of this many credits.
 * 21.4 credits -> 25, 37 -> 40.
 */
export const CREDIT_ROUNDING_STEP = 5;

/** Tender document limits that a project must meet to use the comp credit. */
export const FREE_PROJECT_MAX_PAGES = 20;

/** Value of the complimentary credit bundled at registration. */
export const COMP_CREDIT_SEN = 1000; // RM 10.00

/**
 * Nominal cost recorded against a FREE model, per project.
 *
 * A free model genuinely costs nothing, which makes its cost line a zero and
 * leaves nothing to show in a margin calculation — and, worse, a zero is
 * indistinguishable from a model that simply has no rate. Recording a nominal
 * 1 sen keeps the two apart and gives every project a cost line to display.
 *
 * This is platform policy, not a measurement: it is deliberately flat and NOT
 * derived from token counts, because a free model's cost does not vary with
 * usage.
 */
export const FREE_MODEL_PROJECT_COST_SEN = 1;

/** Minimum balance (credits) before a tender upload can be processed. */
export const MIN_BALANCE_TO_PROCESS = PROJECT_MIN_CHARGE_SEN / SEN_PER_CREDIT; // 10

export interface TopUpOption {
  /** Stable id used by the payment API. */
  key: string;
  /** Amount charged by the gateway, in sen. */
  price: number;
  /** Credits added to the wallet (1:1 with ringgit). */
  credits: number;
  label: string;
}

/** Wallet top-ups sold on the settings page. 1 credit = RM 1. */
export const TOP_UP_OPTIONS: TopUpOption[] = [
  { key: "topup10", price: 1000, credits: 10, label: "RM 10" },
  { key: "topup20", price: 2000, credits: 20, label: "RM 20" },
  { key: "topup30", price: 3000, credits: 30, label: "RM 30" },
  { key: "topup50", price: 5000, credits: 50, label: "RM 50" },
  { key: "topup100", price: 10000, credits: 100, label: "RM 100" },
];

export const TOP_UP_BY_KEY: Record<string, TopUpOption> = Object.fromEntries(
  TOP_UP_OPTIONS.map((o) => [o.key, o])
);

export function isTopUpKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOP_UP_BY_KEY, key);
}

/** Format a sen amount as MYR with two decimals (e.g. RM 10.00). */
export function formatPackagePrice(sen: number): string {
  return `RM ${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** sen → credits, rounded to the ledger's one-decimal precision. */
export function senToCredits(sen: number): number {
  return Math.round((sen / SEN_PER_CREDIT) * 10) / 10;
}

/** credits → sen. */
export function creditsToSen(credits: number): number {
  return Math.round(credits * SEN_PER_CREDIT);
}

/**
 * Round a credit amount up to the next whole multiple of CREDIT_ROUNDING_STEP.
 * The floor of 10 is itself a multiple of 5, so a single pass covers both rules.
 *
 *   21.4 -> 25, 37 -> 40, 10 -> 10, 10.1 -> 15
 *
 * Exact multiples are left alone — rounding up must never add a step to a
 * charge that already lands on the grid.
 */
export function roundUpToCreditStep(credits: number): number {
  const step = CREDIT_ROUNDING_STEP;
  const steps = Math.ceil((credits - 1e-9) / step);
  return Math.max(step, steps * step);
}

/**
 * The price of one project: the size-derived estimate, never below 10 credits
 * and always a whole multiple of 5 credits. There is no ceiling — a large
 * tender simply costs more, and the customer is shown the figure before
 * confirming.
 */
export function applyMinimumProjectCost(credits: number): { credits: number; minCredits: number } {
  const minCredits = MIN_BALANCE_TO_PROCESS;
  return { credits: roundUpToCreditStep(Math.max(credits, minCredits)), minCredits };
}

/**
 * How a project's charge splits between the complimentary credit and the wallet.
 * `compAppliedSen` is how much of the RM 10 comp credit this project consumes;
 * `walletCredits` is what comes out of the balance.
 */
export interface ChargeSplit {
  /** Full charge for the project, in sen. */
  totalSen: number;
  /** Portion covered by the complimentary credit, in sen. */
  compAppliedSen: number;
  /** Portion paid from the wallet balance, in sen. */
  walletSen: number;
  /** Credits to deduct from the ledger. */
  walletCredits: number;
  /** True when the charge is fully covered (nothing to deduct). */
  covered: boolean;
}

export function splitProjectCharge(totalSen: number, compCreditAvailable: boolean): ChargeSplit {
  const compAppliedSen = compCreditAvailable ? Math.min(COMP_CREDIT_SEN, totalSen) : 0;
  const walletSen = Math.max(0, totalSen - compAppliedSen);
  return {
    totalSen,
    compAppliedSen,
    walletSen,
    walletCredits: senToCredits(walletSen),
    covered: walletSen === 0,
  };
}
