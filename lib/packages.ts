/**
 * Customer-facing access packages — the single source of truth for what a
 * customer buys, what they get, and the floor/ceiling on a project's price.
 *
 * Pure data with no server imports, so it is safe to use from client
 * components (settings page), server components (landing variants) and the
 * billing service alike. Money is in sen (MYR cents).
 *
 * Access is permanent ("valid forever"). A purchase grants credits that never
 * expire and imposes a Minimum Project Cost (MPC): the least a project can be
 * charged. Essential also has a hard ceiling — a project priced above it is
 * refused with an upgrade prompt rather than silently charged more.
 */

export interface AccessPackage {
  name: string;
  /** One-off purchase price, in sen. */
  price: number;
  /** Credits granted on purchase (never expire). */
  credits: number;
  /** Minimum Project Cost: the floor charged for any one project, in sen. */
  mpc: number;
  /**
   * Maximum Project Cost for this tier, in sen. Null = no ceiling.
   * When a project's computed cost exceeds this, the charge is refused and the
   * user is told to upgrade.
   */
  cap: number | null;
  /** Short customer-facing summary. */
  blurb: string;
}

export const PACKAGES = {
  essential: {
    name: "Essential Access",
    price: 1000, // RM 10.00
    credits: 10, // balance after purchase = 10
    mpc: 1000, // RM 10.00 minimum per project
    cap: 1000, // projects priced above RM 10 need Full Access
    blurb: "Akses kekal. Satu projek disertakan, kemudian RM 10 minimum setiap projek.",
  },
  full: {
    name: "Full Access",
    price: 10000, // RM 100.00
    credits: 100, // balance after purchase = 100
    mpc: 780, // RM 7.80 minimum per project
    cap: null, // no ceiling
    blurb: "Akses kekal. Untuk kontraktor yang menyediakan tender setiap minggu.",
  },
} as const;

export type PackageKey = keyof typeof PACKAGES;
export interface Package extends AccessPackage {
  key: PackageKey;
}

/** Stable, ordered list for rendering (essential → full). */
export const PACKAGE_LIST: Package[] = (Object.keys(PACKAGES) as PackageKey[]).map((key) => ({
  key,
  ...PACKAGES[key],
}));

/** Tier assumed when a customer has not bought access yet. */
export const DEFAULT_PACKAGE: PackageKey = "essential";

/** Format a sen amount as MYR with two decimals (e.g. RM 29.90). */
export function formatPackagePrice(sen: number): string {
  return `RM ${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Apply a tier's Minimum Project Cost and ceiling to a computed cost.
 *
 * `credits` is the size-derived charge (fractional, ≈ RM 1 per credit);
 * `mpc`/`cap` are in sen. Returns the charge to apply plus, when the tier's
 * ceiling is exceeded, an `overCap` flag the caller must refuse on.
 */
export function applyMinimumProjectCost(
  credits: number,
  tier: PackageKey
): { credits: number; overCap: boolean; capCredits: number | null; minCredits: number } {
  const pkg = PACKAGES[tier];
  // sen → credits is 1:100 (1 credit ≈ RM 1 = 100 sen).
  const minCredits = pkg.mpc / 100;
  const capCredits = pkg.cap === null ? null : pkg.cap / 100;
  const raised = Math.max(credits, minCredits);
  const overCap = capCredits !== null && raised > capCredits + 1e-9;
  return { credits: raised, overCap, capCredits, minCredits };
}
