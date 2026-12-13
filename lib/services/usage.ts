import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getBillingSettings } from "@/lib/services/credits";
import { FREE_MODEL_PROJECT_COST_SEN, SEN_PER_CREDIT } from "@/lib/packages";
import type { UsageRecord } from "@/lib/services/llm/providers";

/**
 * Usage reconciliation.
 *
 * The credit charge is computed UP FRONT from file size (see
 * `estimateProcessingCost`). That estimate is a guess: it caps at 600k characters
 * and assumes 8% text density. This module records what the providers actually
 * billed us for, so every job has both numbers and the real margin is knowable.
 *
 * One document per processing attempt in `processing_usage`.
 */

export interface TaskUsage {
  task: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Portion of inputTokens billed at the (cheaper) cached rate. */
  cachedInputTokens: number;
  calls: number;
  costUsd: number;
  latencyMs: number;
  /** False when no rate covered this call — its cost is unknown, shown as 0. */
  priced?: boolean;
  /** How the rate was found: the model itself, a fallback row, or nothing. */
  priceMatch?: "model" | "fallback" | "none";
}

export interface ProcessingUsageDoc {
  _id?: ObjectId;
  projectId: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  attempt: number;
  /** Credits actually deducted (0 when free retry / admin / refunded). */
  creditsCharged: number;
  /** What the pre-flight estimate predicted, for comparison. */
  estimatedCredits: number | null;
  estimatedTokensIn: number | null;
  estimatedTokensOut: number | null;
  /** Real provider-reported usage, aggregated per task. */
  tasks: TaskUsage[];
  actualTokensIn: number;
  actualTokensOut: number;
  /** Input tokens the provider billed at the cached rate. */
  actualCachedTokens: number;
  /** Raw provider cost in USD at the price table in force at the time. */
  actualCostUsd: number;
  /** Same cost expressed in credits, using the multiplier that was applied. */
  actualCreditsEquivalent: number;
  usdToMyr: number;
  multiplier: number;
  /** Credits charged minus actual cost in credits. Positive = profit. */
  marginCredits: number | null;
  /** True when actuals ran past what we charged (under-billed). */
  underBilled: boolean;
  /** Set when no provider returned usage (e.g. provider omits the field). */
  usageUnavailable: boolean;
  /**
   * Calls that no price row covered. Their cost is unknown, NOT zero — a free
   * model and an unpriced model both produce 0, so they must be told apart.
   */
  unpricedCalls?: number;
  /** The model ids (or chain ids) that had no rate. */
  unpricedModels?: string[];
  /** True when the job ran entirely on a free model and carries the nominal 1 sen. */
  freeModelNominal?: boolean;
  createdAt: Date;
}

/**
 * Find the rate for a call.
 *
 * The MODEL decides the rate. The chain id is only an alias for it, and the
 * alias can be repointed at a different model, so matching on the slot first
 * would silently apply the wrong rate — that is how a job served entirely by a
 * free model was costed at $1.55/M.
 *
 * Returns null when no rate covers this model. A missing rate means the cost is
 * UNKNOWN; substituting another row's rate would report spend that never
 * happened, which is worse than reporting nothing.
 */
function priceFor(
  prices: { providerId: string; model?: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }[],
  providerId: string,
  model: string
): { rate: { providerId: string; model?: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number } | null; exact: boolean } {
  const byModel = model ? prices.find((p) => p.model && p.model === model) : undefined;
  if (byModel) return { rate: byModel, exact: true };
  // No model-stamped row. Only fall back to the slot when the slot still means
  // what it did when the row was written — i.e. there is no model on the row to
  // contradict it. A row that names a DIFFERENT model is not applicable.
  const bySlot = prices.find((p) => p.providerId === providerId && !p.model);
  if (bySlot) return { rate: bySlot, exact: false };
  // An explicit operator-set fallback is the one rate that is allowed to stand
  // in for anything, because it says so.
  const fallback = prices.find((p) => p.providerId === "default");
  if (fallback) return { rate: fallback, exact: false };
  return { rate: null, exact: false };
}

/**
 * Cost one call, splitting cached input tokens off at their own rate.
 *
 * Cached prompt tokens are billed far cheaper by most providers, so charging
 * every input token at the full input rate overstates spend — GLM-1 reports
 * 9,216 of 11,869 input tokens as cached, which is most of the bill.
 * When no cached price is configured the normal input rate applies (a
 * deliberately conservative, i.e. higher, cost).
 */
function costOfCall(
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
  price: { inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }
): number {
  const cached = Math.min(Math.max(0, cachedInputTokens), Math.max(0, inputTokens));
  const uncached = Math.max(0, inputTokens - cached);
  const cachedRate = price.cachedInputUsdPerM ?? price.inputUsdPerM;
  return (
    (uncached / 1e6) * price.inputUsdPerM +
    (cached / 1e6) * cachedRate +
    (outputTokens / 1e6) * price.outputUsdPerM
  );
}

/** Aggregate raw per-call records into per-task rows plus totals. */
export function summariseUsage(
  records: UsageRecord[],
  prices: { providerId: string; model?: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }[]
): {
  tasks: TaskUsage[];
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
  costUsd: number;
  /** Calls that no rate covered — their cost is unknown, not zero. */
  unpricedCalls: number;
  unpricedModels: string[];
  /** Every call ran on a zero-rate model: the project cost nothing to run. */
  usedFreeModel: boolean;
} {
  const byTask = new Map<string, TaskUsage>();
  let tokensIn = 0;
  let tokensOut = 0;
  let cachedTokens = 0;
  let costUsd = 0;
  let unpricedCalls = 0;
  const unpricedModels = new Set<string>();
  /**
   * True when every priced call in this job used a rate of zero — i.e. the
   * project genuinely ran on a free model. Distinct from "unpriced", which means
   * we do not know the rate at all.
   */
  let allPricedCallsFree = true;

  for (const r of records) {
    const { rate, exact } = priceFor(prices, r.providerId, r.model);
    const cached = Math.min(Math.max(0, r.cachedInputTokens ?? 0), Math.max(0, r.inputTokens));
    // No rate for this model → the cost is unknown. Do NOT invent one.
    const cost = rate ? costOfCall(r.inputTokens, cached, r.outputTokens, rate) : 0;
    if (!rate) {
      unpricedCalls += 1;
      unpricedModels.add(r.model || r.providerId);
      allPricedCallsFree = false;
    } else if (rate.inputUsdPerM !== 0 || rate.outputUsdPerM !== 0) {
      allPricedCallsFree = false;
    }
    tokensIn += r.inputTokens;
    tokensOut += r.outputTokens;
    cachedTokens += cached;
    costUsd += cost;

    // Key by model, so a project served by two models shows two lines rather
    // than silently merging them under one chain slot.
    const key = `${r.task}|${r.providerName}|${r.model}`;
    const existing = byTask.get(key);
    if (existing) {
      existing.inputTokens += r.inputTokens;
      existing.outputTokens += r.outputTokens;
      existing.cachedInputTokens += cached;
      existing.calls += 1;
      existing.costUsd += cost;
      existing.latencyMs += r.latencyMs;
    } else {
      byTask.set(key, {
        task: r.task,
        provider: r.providerName,
        model: r.model,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cachedInputTokens: cached,
        calls: 1,
        costUsd: cost,
        latencyMs: r.latencyMs,
        priced: Boolean(rate),
        priceMatch: rate ? (rate.model && exact ? "model" : "fallback") : "none",
      });
    }
  }

  return {
    tasks: [...byTask.values()],
    tokensIn,
    tokensOut,
    cachedTokens,
    costUsd,
    unpricedCalls,
    unpricedModels: [...unpricedModels],
    usedFreeModel: records.length > 0 && allPricedCallsFree && unpricedCalls === 0,
  };
}

/**
 * Persist the reconciliation record for a finished (or failed) attempt.
 * Never throws — a bookkeeping failure must not fail the user's job.
 */
export async function recordProcessingUsage(input: {
  projectId: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  attempt: number;
  records: UsageRecord[];
  creditsCharged: number;
  estimatedCredits: number | null;
  estimatedTokensIn: number | null;
  estimatedTokensOut: number | null;
}): Promise<ProcessingUsageDoc | null> {
  try {
    const billing = await getBillingSettings();
    const { tasks, tokensIn, tokensOut, cachedTokens, costUsd, unpricedCalls, unpricedModels, usedFreeModel } =
      summariseUsage(input.records, billing.prices);

    // A free model costs nothing, so its cost line would be a bare zero with
    // nothing to show. Record a nominal 1 sen per project instead — flat, not
    // scaled by tokens, because a free model's cost does not vary with usage.
    // Applied here (per job) rather than per call so the total is 1 sen, not 1
    // sen × calls.
    const pricedCostUsd = usedFreeModel ? (FREE_MODEL_PROJECT_COST_SEN / SEN_PER_CREDIT) / billing.usdToMyr : costUsd;
    const actualCredits = pricedCostUsd * billing.usdToMyr * billing.creditMultiplier;

    const doc: ProcessingUsageDoc = {
      projectId: input.projectId,
      userId: input.userId,
      documentId: input.documentId,
      attempt: input.attempt,
      creditsCharged: input.creditsCharged,
      estimatedCredits: input.estimatedCredits,
      estimatedTokensIn: input.estimatedTokensIn,
      estimatedTokensOut: input.estimatedTokensOut,
      tasks,
      actualTokensIn: tokensIn,
      actualTokensOut: tokensOut,
      actualCachedTokens: cachedTokens,
      actualCostUsd: Math.round(pricedCostUsd * 1e6) / 1e6,
      actualCreditsEquivalent: Math.round(actualCredits * 100) / 100,
      usdToMyr: billing.usdToMyr,
      multiplier: billing.creditMultiplier,
      marginCredits:
        input.creditsCharged > 0 ? Math.round((input.creditsCharged - actualCredits) * 100) / 100 : null,
      underBilled: input.creditsCharged > 0 && actualCredits > input.creditsCharged,
      usageUnavailable: input.records.length === 0,
      unpricedCalls,
      unpricedModels,
      freeModelNominal: usedFreeModel,
      createdAt: new Date(),
    };

    const db = await getDb();
    await db.collection("processing_usage").insertOne(doc);

    if (doc.underBilled) {
      logger.warn("usage.under_billed", {
        projectId: input.projectId.toString(),
        attempt: input.attempt,
        charged: doc.creditsCharged,
        actualCostCredits: doc.actualCreditsEquivalent,
        ratio: doc.creditsCharged > 0 ? doc.actualCreditsEquivalent / doc.creditsCharged : null,
      });
    }
    return doc;
  } catch (err) {
    logger.error("usage.record_failed", { error: String(err) });
    return null;
  }
}
