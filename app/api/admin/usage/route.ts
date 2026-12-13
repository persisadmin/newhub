import { ok, handleError } from "@/lib/api";
import { requireUser, requireSuperAdmin } from "@/lib/auth-helpers";
import { getDb } from "@/lib/db";
import { getLlmSettings } from "@/lib/services/llm/settings";

export const dynamic = "force-dynamic";

/**
 * Admin: estimate vs actual AI spend per processing attempt.
 *
 * Every pipeline run writes a row to `processing_usage` (see
 * lib/services/usage.ts) carrying the credits charged and the provider-reported
 * token counts. This endpoint aggregates them so the real margin per credit is
 * visible, and surfaces jobs where actual spend exceeded what was billed.
 *
 * Rows written before usage capture existed have no such record — that is
 * expected, and `recordedAttempts` vs `totalAttempts` makes the gap explicit.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    // Cost and margin are SUPER_ADMIN-only, the same gate as /api/admin/costs.
    // Being an admin is not enough.
    requireSuperAdmin(user);
    const db = await getDb();

    const url = new URL(req.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

    const usage = await db
      .collection("processing_usage")
      .find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    const totals = await db
      .collection("processing_usage")
      .aggregate<{
        n: number;
        creditsCharged: number;
        actualCredits: number;
        actualCostUsd: number;
        tokensIn: number;
        tokensOut: number;
        underBilled: number;
        noUsage: number;
      }>([
        {
          $group: {
            _id: null,
            n: { $sum: 1 },
            creditsCharged: { $sum: "$creditsCharged" },
            actualCredits: { $sum: "$actualCreditsEquivalent" },
            actualCostUsd: { $sum: "$actualCostUsd" },
            tokensIn: { $sum: "$actualTokensIn" },
            tokensOut: { $sum: "$actualTokensOut" },
            underBilled: { $sum: { $cond: ["$underBilled", 1, 0] } },
            noUsage: { $sum: { $cond: ["$usageUnavailable", 1, 0] } },
          },
        },
      ])
      .toArray();

    const t = totals[0] ?? {
      n: 0,
      creditsCharged: 0,
      actualCredits: 0,
      actualCostUsd: 0,
      tokensIn: 0,
      tokensOut: 0,
      underBilled: 0,
      noUsage: 0,
    };

    const totalAttempts = await db.collection("processing_jobs").countDocuments({});
    const aiShare =
      t.creditsCharged > 0 ? (t.actualCredits / t.creditsCharged) * 100 : null;

    // Which models in rotation have no exact price row (i.e. are costed at
    // "default")? Surfaced because a blanket default silently misprices calls.
    //
    // The chain comes from the LLM settings service (the Railway variables),
    // not from the raw settings doc — reading the doc directly would miss it.
    const llmSettings = await getLlmSettings();
    const billingSettings = await db.collection("settings").findOne({ _id: "billing" as never });
    const configuredPrices = (billingSettings?.prices as
      | { providerId: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number }[]
      | undefined) ?? [];
    const enabledProviders = llmSettings.models.filter((p) => p.enabled);

    const priceCoverage = enabledProviders.map((p) => {
      const exact = configuredPrices.find((x) => x.providerId === p.id);
      const fallback =
        configuredPrices.find((x) => x.providerId === "default") ?? {
          inputUsdPerM: 0.5,
          outputUsdPerM: 2.5,
        };
      const applied = exact ?? fallback;
      // The chain entry id only — the model behind it stays on the server.
      return {
        providerId: p.id,
        name: p.id,
        exactMatch: Boolean(exact),
        priceUsed: applied,
      };
    });

    // Per-task breakdown across all recorded runs: which pipeline stage
    // actually eats the tokens.
    const byTask = await db
      .collection("processing_usage")
      .aggregate<{ _id: string; calls: number; costUsd: number; tokensIn: number; tokensOut: number }>([
        { $unwind: "$tasks" },
        {
          $group: {
            _id: "$tasks.task",
            calls: { $sum: "$tasks.calls" },
            costUsd: { $sum: "$tasks.costUsd" },
            tokensIn: { $sum: "$tasks.inputTokens" },
            tokensOut: { $sum: "$tasks.outputTokens" },
          },
        },
        { $sort: { costUsd: -1 } },
      ])
      .toArray();

    return ok({
      summary: {
        recordedAttempts: t.n,
        totalAttempts,
        coveragePct: totalAttempts > 0 ? Math.round((t.n / totalAttempts) * 100) : null,
        creditsCharged: Math.round(t.creditsCharged * 10) / 10,
        actualCreditsEquivalent: Math.round(t.actualCredits * 100) / 100,
        actualCostUsd: Math.round(t.actualCostUsd * 1e4) / 1e4,
        aiShareOfRevenuePct: aiShare === null ? null : Math.round(aiShare * 10) / 10,
        marginCredits: Math.round((t.creditsCharged - t.actualCredits) * 100) / 100,
        tokensIn: t.tokensIn,
        tokensOut: t.tokensOut,
        underBilledRuns: t.underBilled,
        runsWithoutUsage: t.noUsage,
      },
      priceCoverage,
      byTask,
      runs: usage.map((u) => ({
        projectId: String(u.projectId),
        attempt: u.attempt,
        creditsCharged: u.creditsCharged,
        actualCreditsEquivalent: u.actualCreditsEquivalent,
        actualCostUsd: u.actualCostUsd,
        actualTokensIn: u.actualTokensIn,
        actualTokensOut: u.actualTokensOut,
        estimatedTokensIn: u.estimatedTokensIn,
        estimatedTokensOut: u.estimatedTokensOut,
        marginCredits: u.marginCredits,
        underBilled: u.underBilled,
        usageUnavailable: u.usageUnavailable,
        // Per-task rows keep the chain entry id, not the model id.
        tasks: (u.tasks ?? []).map((t: {
          task: string;
          provider: string;
          model: string;
          inputTokens: number;
          outputTokens: number;
          cachedInputTokens: number;
          calls: number;
          costUsd: number;
          latencyMs: number;
        }) => ({
          task: t.task,
          provider: t.provider,
          inputTokens: t.inputTokens,
          outputTokens: t.outputTokens,
          cachedInputTokens: t.cachedInputTokens,
          calls: t.calls,
          costUsd: t.costUsd,
          latencyMs: t.latencyMs,
        })),
        createdAt: u.createdAt,
      })),
    });
  } catch (err) {
    return handleError(err);
  }
}
