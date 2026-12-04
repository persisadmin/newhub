/**
 * Customer-facing credit packages — the single source of truth for what a
 * customer buys and what they get.
 *
 * Pure data with no server imports, so it is safe to use from client
 * components (settings page), server components (landing variants) and the
 * billing service alike. Prices are in sen (MYR cents).
 *
 * 1 credit covers roughly RM 1 of processing cost. Credits never expire; each
 * purchase also activates a 30-day subscription (uploads and processing require
 * an active one). Package prices and credit counts are marketing decisions, so
 * the per-credit value can differ between tiers.
 */

export const PACKAGES = {
  starter: { name: "Starter", price: 2990, credits: 30 },
  professional: { name: "Professional", price: 4990, credits: 55 },
  enterprise: { name: "Enterprise", price: 9990, credits: 120 },
} as const;

export type PackageKey = keyof typeof PACKAGES;

export interface Package {
  key: PackageKey;
  name: string;
  /** Price in sen. */
  price: number;
  credits: number;
}

/** Stable, ordered list for rendering (starter → professional → enterprise). */
export const PACKAGE_LIST: Package[] = (Object.keys(PACKAGES) as PackageKey[]).map((key) => ({
  key,
  ...PACKAGES[key],
}));

/** Format a sen amount as MYR with two decimals (e.g. RM 29.90). */
export function formatPackagePrice(sen: number): string {
  return `RM ${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
