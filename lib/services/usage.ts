import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getBillingSettings } from "@/lib/services/credits";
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
  createdAt: Date;
}

function priceFor(
  prices: { providerId: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }[],
  providerId: string
) {
  return (
    prices.find((p) => p.providerId === providerId) ??
    prices.find((p) => p.providerId === "default") ?? {
      inputUsdPerM: 0.5,
      outputUsdPerM: 2.5,
    }
  );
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
  prices: { providerId: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }[]
): { tasks: TaskUsage[]; tokensIn: number; tokensOut: number; cachedTokens: number; costUsd: number } {
  const byTask = new Map<string, TaskUsage>();
  let tokensIn = 0;
  let tokensOut = 0;
  let cachedTokens = 0;
  let costUsd = 0;

  for (const r of records) {
    const price = priceFor(prices, r.providerId);
    const cached = Math.min(Math.max(0, r.cachedInputTokens ?? 0), Math.max(0, r.inputTokens));
    const cost = costOfCall(r.inputTokens, cached, r.outputTokens, price);
    tokensIn += r.inputTokens;
    tokensOut += r.outputTokens;
    cachedTokens += cached;
    costUsd += cost;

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
      });
    }
  }

  return { tasks: [...byTask.values()], tokensIn, tokensOut, cachedTokens, costUsd };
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
    const { tasks, tokensIn, tokensOut, cachedTokens, costUsd } = summariseUsage(input.records, billing.prices);
    const actualCredits = costUsd * billing.usdToMyr * billing.creditMultiplier;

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
      actualCostUsd: Math.round(costUsd * 1e6) / 1e6,
      actualCreditsEquivalent: Math.round(actualCredits * 100) / 100,
      usdToMyr: billing.usdToMyr,
      multiplier: billing.creditMultiplier,
      marginCredits:
        input.creditsCharged > 0 ? Math.round((input.creditsCharged - actualCredits) * 100) / 100 : null,
      underBilled: input.creditsCharged > 0 && actualCredits > input.creditsCharged,
      usageUnavailable: input.records.length === 0,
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
