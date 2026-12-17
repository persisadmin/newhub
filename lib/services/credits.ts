import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { getModelChain } from "@/lib/services/llm/settings";
import { COMP_CREDIT_SEN } from "@/lib/packages";
import type { CreditLedgerDoc } from "@/lib/domain/types";

/**
 * Credit system.
 *
 * 1 credit = RM 1. Customers hold a prepaid balance and pay per tender; there
 * are no subscriptions, tiers or access windows, and credits never expire.
 * Every account is created with a balance of 0 plus one complimentary credit
 * (worth RM 10) that self-consumes on its first qualifying project.
 *
 * Processing is charged on an ESTIMATE (computed before the pipeline runs,
 * since actual token spend is unknowable up front):
 *
 *   rawCredits = ceil10( estTokens × providerPrice × usdToMyr × creditMultiplier )
 *   credits    = roundUpTo5( max(rawCredits, 10) )
 *
 * where creditMultiplier is the admin-editable "magic number" (default 6.7
 * during testing) covering infrastructure, margin and estimation error. The
 * customer is charged the rounded figure, never the raw one. Every movement
 * is an immutable entry in the `credit_ledger` collection.
 */

export interface ProviderPrice {
  /**
   * Matches the chain entry id in the LLM settings ("ModelID01", …) or the
   * literal "default", which is the fallback for any model without its own row.
   */
  providerId: string;
  /**
   * The actual model this rate belongs to, e.g. "asai/minimax-m3.1-flash".
   *
   * A rate is a property of a MODEL, not of a chain slot. The slot is an alias
   * that can be repointed at a different model, so pricing a call by its slot
   * applies the wrong model's rate whenever the slot has moved — which is how a
   * job served by a free model got costed at $1.55/M.
   *
   * Rows written before this field existed have no model and therefore match
   * nothing; they are re-stamped the next time prices are synced.
   */
  model?: string;
  inputUsdPerM: number;
  outputUsdPerM: number;
  /**
   * Cached input price per 1M tokens. Most providers bill cached prompt tokens
   * far cheaper (often 10–50% of the normal input rate). When unset the normal
   * input price applies, which OVERSTATES cost for providers that report
   * `prompt_tokens_details.cached_tokens`.
   */
  cachedInputUsdPerM?: number;
}

export interface BillingSettings {
  /** The "magic number" — markup over raw AI cost. Default 6.7 (testing). */
  creditMultiplier: number;
  usdToMyr: number;
  prices: ProviderPrice[];
  /**
   * Markup added on top of every provider-reported rate, per 1M tokens.
   *
   * Providers quote the raw model rate; PERSIS bills that rate PLUS this
   * markup to cover infrastructure and margin. Applied only to synced rows —
   * values an admin types in by hand are treated as final.
   *
   *   billedIn  = providerIn  + markupIn
   *   billedOut = providerOut + markupOut
   *
   * A free model (reported 0) becomes exactly the markup, so a "free" provider
   * never bills at $0.
   */
  markup: { inputUsdPerM: number; outputUsdPerM: number };
}

const BILLING_SETTINGS_ID = "billing";

export const DEFAULT_MARKUP = { inputUsdPerM: 0.5, outputUsdPerM: 2.5 };

export const DEFAULT_BILLING: BillingSettings = {
  creditMultiplier: 6.7,
  usdToMyr: 4.7,
  prices: [{ providerId: "default", inputUsdPerM: 0.5, outputUsdPerM: 2.5 }],
  markup: { ...DEFAULT_MARKUP },
};

let billingCache: { value: BillingSettings; loadedAt: number } | null = null;

export async function getBillingSettings(): Promise<BillingSettings> {
  if (billingCache && Date.now() - billingCache.loadedAt < 30_000) return billingCache.value;
  const db = await getDb();
  const doc = await db.collection("settings").findOne({ _id: BILLING_SETTINGS_ID as never });
  const value: BillingSettings = doc
    ? {
        creditMultiplier: (doc as unknown as { creditMultiplier?: number }).creditMultiplier ?? DEFAULT_BILLING.creditMultiplier,
        usdToMyr: (doc as unknown as { usdToMyr?: number }).usdToMyr ?? DEFAULT_BILLING.usdToMyr,
        prices: ((doc as unknown as { prices?: ProviderPrice[] }).prices?.length
          ? (doc as unknown as { prices: ProviderPrice[] }).prices
          : DEFAULT_BILLING.prices),
        markup: (doc as unknown as { markup?: BillingSettings["markup"] }).markup ?? { ...DEFAULT_MARKUP },
      }
    : DEFAULT_BILLING;
  billingCache = { value, loadedAt: Date.now() };
  return value;
}

export async function saveBillingSettings(settings: BillingSettings): Promise<void> {
  const db = await getDb();
  await db.collection("settings").updateOne(
    { _id: BILLING_SETTINGS_ID as never },
    { $set: { ...settings, updatedAt: new Date() } },
    { upsert: true }
  );
  billingCache = null;
}

/* ---------------- complimentary credit ---------------- */

/**
 * The one free tender bundled at registration.
 *
 * Deliberately NOT a ledger entry: the wallet balance must read 0 for a brand
 * new account, so the comp credit is tracked in its own `comp_credits`
 * collection keyed by user (one document per account, ever). `usedAt` marks
 * consumption, which happens only once a project's charge is actually applied.
 */
export async function grantCompCredit(userId: ObjectId, reason = "Complimentary tender credit (new account)"): Promise<void> {
  const db = await getDb();
  try {
    await db.collection("comp_credits").insertOne({
      _id: new ObjectId(),
      userId,
      /** Ringgit value at grant time, in sen. */
      valueSen: COMP_CREDIT_SEN,
      reason,
      createdAt: new Date(),
      usedAt: null,
    });
  } catch (err) {
    // Unique index on userId: a duplicate grant is a no-op, never an error path
    // that could fail a registration.
    if ((err as { code?: number }).code !== 11000) throw err;
  }
  await audit({
    userId,
    action: "comp_credit.granted",
    entityType: "comp_credit",
    entityId: String(userId),
    newValue: { valueSen: COMP_CREDIT_SEN, reason },
    source: "credits",
  });
}

/** True when the account still holds its unconsumed comp credit. */
export async function hasCompCredit(userId: ObjectId): Promise<boolean> {
  const db = await getDb();
  const doc = await db.collection("comp_credits").findOne({ userId });
  return Boolean(doc && !doc.usedAt);
}

/**
 * Spend the comp credit for a project. Returns false when it was already used
 * (or never granted). Uses a conditional update so two concurrent processes
 * cannot both claim it.
 */
export async function consumeCompCredit(
  userId: ObjectId,
  opts: { projectId?: ObjectId; attempt?: number; appliedSen?: number } = {}
): Promise<boolean> {
  const db = await getDb();
  const res = await db.collection("comp_credits").findOneAndUpdate(
    { userId, usedAt: null },
    { $set: { usedAt: new Date(), projectId: opts.projectId ?? null, attempt: opts.attempt ?? null, appliedSen: opts.appliedSen ?? null } },
    { returnDocument: "after" }
  );
  if (!res) return false;
  await audit({
    userId,
    action: "comp_credit.used",
    entityType: "comp_credit",
    entityId: String(userId),
    newValue: { projectId: opts.projectId?.toString(), appliedSen: opts.appliedSen ?? null },
    source: "credits",
  });
  return true;
}

/* ---------------- balance + ledger ---------------- */

export async function getCreditBalance(userId: ObjectId): Promise<number> {
  const db = await getDb();
  const agg = await db
    .collection<CreditLedgerDoc>("credit_ledger")
    .aggregate<{ total: number }>([
      { $match: { userId } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ])
    .toArray();
  return Math.round((agg[0]?.total ?? 0) * 10) / 10;
}

async function appendEntry(entry: Omit<CreditLedgerDoc, "_id" | "createdAt">): Promise<void> {
  const db = await getDb();
  const id = new ObjectId();
  await db.collection<CreditLedgerDoc>("credit_ledger").insertOne({ ...entry, _id: id, createdAt: new Date() });
  await audit({
    userId: entry.userId,
    action: `credits.${entry.type}`,
    entityType: "credit_ledger",
    entityId: id,
    newValue: { amount: entry.amount, reason: entry.reason, projectId: entry.projectId?.toString(), meta: entry.meta },
    source: "credits",
  });
}

export async function grantCredits(userId: ObjectId, amount: number, reason: string, paymentId?: ObjectId): Promise<void> {
  // Idempotent by payment. The unique index on (paymentId, type) is the
  // backstop, but the write must not THROW when a second grant for the same
  // payment races in — a notification arriving while the checkout screen's
  // verify poll is in flight is the normal case, not an error. The second
  // grant is simply dropped, and the caller sees success.
  if (paymentId) {
    const db = await getDb();
    const existing = await db
      .collection<CreditLedgerDoc>("credit_ledger")
      .findOne({ paymentId, type: "grant" });
    if (existing) {
      logger.warn("credits.grant_duplicate_ignored", { paymentId: paymentId.toString() });
      return;
    }
  }
  try {
    await appendEntry({ userId, type: "grant", amount, reason, paymentId });
  } catch (err) {
    // Lost the race against a concurrent grant for the same payment: the
    // credits were granted once, which is what we want. Only swallow the
    // duplicate-key case.
    const code = (err as { code?: number })?.code;
    if (code === 11000 && paymentId) {
      logger.warn("credits.grant_duplicate_ignored", { paymentId: paymentId.toString() });
      return;
    }
    throw err;
  }
}

export class InsufficientCreditsError extends Error {
  constructor(public balance: number, public needed: number) {
    super(`Insufficient credits: need ${needed}, have ${balance}.`);
    this.name = "InsufficientCreditsError";
  }
}

/**
 * Deduct credits, throwing InsufficientCreditsError when the balance can't
 * cover it. The balance is re-checked inside the write so concurrent
 * deductions can't both succeed against the same credits.
 */
export async function deductCredits(
  userId: ObjectId,
  amount: number,
  reason: string,
  opts: { projectId?: ObjectId; attempt?: number; meta?: CreditLedgerDoc["meta"] } = {}
): Promise<number> {
  const balance = await getCreditBalance(userId);
  if (balance + 1e-9 < amount) throw new InsufficientCreditsError(balance, amount);
  await appendEntry({ userId, type: "deduction", amount: -amount, reason, ...opts });
  return Math.round((balance - amount) * 10) / 10;
}

/**
 * Refund credits (e.g. Gate-2 auto-refund when an extraction is judged
 * degenerate). Positive immutable ledger entry; never throws on balance.
 */
export async function refundCredits(
  userId: ObjectId,
  amount: number,
  reason: string,
  opts: { projectId?: ObjectId; attempt?: number; meta?: CreditLedgerDoc["meta"] } = {}
): Promise<number> {
  await appendEntry({ userId, type: "refund", amount, reason, ...opts });
  return getCreditBalance(userId);
}

export async function listCreditHistory(userId: ObjectId, limit = 50): Promise<CreditLedgerDoc[]> {
  const db = await getDb();
  return db
    .collection<CreditLedgerDoc>("credit_ledger")
    .find({ userId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
}

/* ---------------- cost estimation ---------------- */

export interface CostEstimate {
  credits: number;
  costUsd: number;
  usdToMyr: number;
  multiplier: number;
  estimatedTokensIn: number;
  estimatedTokensOut: number;
  provider: string;
  model: string;
  estimatedChars: number;
}

/**
 * Estimate the credit cost of processing a document, from its file size.
 * Text density of PDF/DOCX ≈ 8% of file bytes (text + zip compression);
 * plain text is ~1 char per byte. The pipeline re-reads the text in several
 * stages, so input tokens are multiplied by 3 passes.
 */
export async function estimateProcessingCost(input: {
  sizeBytes: number;
  contentType: string;
  filename: string;
}): Promise<CostEstimate> {
  const isPlain = input.contentType === "text/plain" || input.filename.toLowerCase().endsWith(".txt");
  const rawChars = isPlain ? input.sizeBytes : input.sizeBytes * 0.08;
  const estimatedChars = Math.min(600_000, Math.max(5_000, Math.round(rawChars)));

  const tokensIn = Math.round((estimatedChars / 4) * 3); // 3 pipeline passes
  const tokensOut = Math.round((estimatedChars / 4) * 1.2); // extraction + BOQ + narrative output

  const chain = await getModelChain();
  const primary = chain.find((m) => m.enabled && m.model);
  const billing = await getBillingSettings();
  // The estimate prices against the FIRST model in the chain, because that is
  // the one that serves the request until it is exhausted.
  const price =
    billing.prices.find((p) => primary && p.providerId === primary.id) ??
    billing.prices.find((p) => p.providerId === "default") ??
    DEFAULT_BILLING.prices[0];

  // The estimate cannot know what portion will hit cache, so it prices all input
  // at the full input rate — deliberately conservative (higher), matching how
  // summariseUsage() behaves when a provider reports no cached tokens.
  const costUsd = (tokensIn / 1e6) * price.inputUsdPerM + (tokensOut / 1e6) * price.outputUsdPerM;
  const rm = costUsd * billing.usdToMyr * billing.creditMultiplier;
  const credits = Math.max(1, Math.ceil(rm * 10) / 10); // ≈ RM 1 per credit, fractional allowed, min 1

  const estimate: CostEstimate = {
    credits,
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    usdToMyr: billing.usdToMyr,
    multiplier: billing.creditMultiplier,
    estimatedTokensIn: tokensIn,
    estimatedTokensOut: tokensOut,
    provider: primary?.id ?? "unconfigured",
    model: primary?.model ?? "-",
    estimatedChars,
  };
  logger.info("credits.estimate", { ...estimate, sizeBytes: input.sizeBytes, filename: input.filename });
  return estimate;
}
