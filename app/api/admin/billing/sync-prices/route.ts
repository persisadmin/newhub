import { ok, handleError } from "@/lib/api";
import { requireRole, requireUser } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { getLlmSettings } from "@/lib/services/llm/settings";
import { syncPricesFromProviders } from "@/lib/services/price-sync";

export const dynamic = "force-dynamic";

/**
 * Admin: sync the credit-billing price table from provider metadata.
 *
 * GET  ?dryRun=1  -> preview what would change (writes nothing)
 * POST            -> apply and persist
 *
 * Prices come from each enabled provider's /models endpoint when the gateway
 * publishes per-model `rates`. Providers that expose none are reported as
 * "no-rates" and left untouched — this never invents a price.
 */
async function run(dryRun: boolean) {
  const user = await requireUser();
  requireRole(user, "admin");
  const llm = await getLlmSettings();
  const results = await syncPricesFromProviders(
    llm.models,
    { baseUrl: llm.baseUrl, apiKey: llm.apiKey },
    { dryRun }
  );
  return { results, dryRun };
}

export async function GET(req: Request) {
  try {
    const dryRun = new URL(req.url).searchParams.get("dryRun") !== "0";
    return ok(await run(dryRun));
  } catch (err) {
    return handleError(err);
  }
}

export async function POST() {
  try {
    const result = await run(false);
    const user = await requireUser();
    await audit({
      userId: user.id,
      action: "billing.prices_synced_from_providers",
      entityType: "settings",
      entityId: "billing",
      newValue: {
        results: result.results.map((r) => ({
          providerId: r.providerId,
          modelId: r.modelId,
          action: r.action,
          prices: r.prices,
        })),
      },
      source: "admin",
    });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
