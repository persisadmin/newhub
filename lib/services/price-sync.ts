import { logger } from "@/lib/logger";
import { getBillingSettings, saveBillingSettings } from "@/lib/services/credits";
import type { ProviderPrice } from "@/lib/services/credits";
import type { ProviderConfig } from "@/lib/services/llm/settings";

/**
 * Sync token prices from provider metadata into the billing price table.
 *
 * OpenAI's /models endpoint carries no pricing, but gateways that resell models
 * commonly do — this project's provider (serveras.click) returns a `rates`
 * object per model:
 *
 *   { "id": "asai/minimax-m3.1-flash", "billing_mode": "paid",
 *     "rates": { "input": "1.050000", "output": "5.250000", "cache": "0.131250" } }
 *
 * Units are USD per 1M tokens, which is exactly what BillingSettings.prices
 * expects, so no conversion is needed. When a provider exposes no rates the
 * existing row (or "default") is left untouched rather than guessed.
 */

export interface ModelRate {
  modelId: string;
  billingMode?: string;
  inputUsdPerM: number;
  outputUsdPerM: number;
  cachedInputUsdPerM?: number;
}

export interface SyncResult {
  providerId: string;
  providerName: string;
  modelId: string;
  action: "added" | "updated" | "unchanged" | "no-rates" | "error";
  /** Rates as billed (provider rate + markup). */
  prices?: {
    inputUsdPerM: number;
    outputUsdPerM: number;
    cachedInputUsdPerM?: number;
  };
  /** Raw provider-reported rates, before markup. */
  reported?: {
    inputUsdPerM: number;
    outputUsdPerM: number;
    cachedInputUsdPerM?: number;
  };
  error?: string;
}

/** Fetch /models from one provider. Returns [] when unreachable. */
export async function fetchModelRates(provider: ProviderConfig): Promise<ModelRate[]> {
  const base = provider.baseUrl.replace(/\/$/, "");

  // Some gateways serve /models publicly, so a valid-looking response does not
  // prove the API key works. Verify authentication with a minimal real call
  // first; if the key is dead, writing a price row would be a lie.
  const probe = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      messages: [{ role: "user", content: "ok" }],
      max_completion_tokens: 1,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (probe.status === 401 || probe.status === 403) {
    throw new Error(`API key rejected (HTTP ${probe.status})`);
  }

  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${provider.apiKey}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from /models`);
  const body = (await res.json()) as {
    data?: Array<{
      id?: string;
      billing_mode?: string;
      rates?: { input?: string | number; output?: string | number; cache?: string | number };
    }>;
  };
  const list = Array.isArray(body.data) ? body.data : [];
  return list
    .filter((m) => m.id && m.rates)
    .map((m) => {
      const num = (v: string | number | undefined) => {
        const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
        return Number.isFinite(n) ? n : undefined;
      };
      return {
        modelId: String(m.id),
        billingMode: m.billing_mode,
        inputUsdPerM: num(m.rates?.input) ?? 0,
        outputUsdPerM: num(m.rates?.output) ?? 0,
        cachedInputUsdPerM: num(m.rates?.cache),
      };
    });
}

/**
 * Reconcile the billing price table with what each enabled provider reports.
 *
 * Matching is per-provider (providerId), because two providers can serve the
 * same model at different prices and cost must follow the provider that
 * actually answered. Rows for disabled providers are left alone.
 *
 * `dryRun` computes the same result without writing — used by the admin preview.
 */
export async function syncPricesFromProviders(
  providers: ProviderConfig[],
  opts: { dryRun?: boolean } = {}
): Promise<SyncResult[]> {
  const billing = await getBillingSettings();
  const prices: ProviderPrice[] = billing.prices.map((p) => ({ ...p }));
  const results: SyncResult[] = [];

  for (const provider of providers.filter((p) => p.enabled && p.apiKey)) {
    let rates: ModelRate[];
    try {
      rates = await fetchModelRates(provider);
    } catch (err) {
      results.push({
        providerId: provider.id,
        providerName: provider.name,
        modelId: provider.model,
        action: "error",
        error: String(err instanceof Error ? err.message : err),
      });
      continue;
    }

    const rate = rates.find((r) => r.modelId === provider.model);
    if (!rate) {
      results.push({
        providerId: provider.id,
        providerName: provider.name,
        modelId: provider.model,
        action: "no-rates",
        error: "model not listed in /models, or no rates published",
      });
      continue;
    }

    // A free model legitimately costs nothing, but a *paid* model reporting
    // zero rates is metadata we should not trust — writing $0 would make every
    // such call look free and silently destroy the margin figures.
    const zeroRates = rate.inputUsdPerM === 0 && rate.outputUsdPerM === 0;
    if (zeroRates && rate.billingMode !== "free") {
      results.push({
        providerId: provider.id,
        providerName: provider.name,
        modelId: provider.model,
        action: "no-rates",
        error: `provider reports zero rates for a "${rate.billingMode ?? "unknown"}" model`,
      });
      continue;
    }

    // Providers quote the raw model rate; bill it PLUS the configured markup,
    // so a "free" model still bills at the markup rather than $0. Clamped at
    // zero so a bogus negative rate can never produce a negative price.
    const markup = billing.markup;
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    const bill = (raw: number, add: number) => round(Math.max(0, raw + add));
    const next: ProviderPrice = {
      providerId: provider.id,
      inputUsdPerM: bill(rate.inputUsdPerM, markup.inputUsdPerM),
      outputUsdPerM: bill(rate.outputUsdPerM, markup.outputUsdPerM),
      ...(rate.cachedInputUsdPerM !== undefined
        ? { cachedInputUsdPerM: bill(rate.cachedInputUsdPerM, markup.inputUsdPerM) }
        : {}),
    };

    const idx = prices.findIndex((p) => p.providerId === provider.id);
    const prev = idx >= 0 ? prices[idx] : null;
    const changed =
      !prev ||
      prev.inputUsdPerM !== next.inputUsdPerM ||
      prev.outputUsdPerM !== next.outputUsdPerM ||
      prev.cachedInputUsdPerM !== next.cachedInputUsdPerM;

    if (idx >= 0) prices[idx] = next;
    else prices.push(next);

    results.push({
      providerId: provider.id,
      providerName: provider.name,
      modelId: provider.model,
      action: !prev ? "added" : changed ? "updated" : "unchanged",
      prices: {
        inputUsdPerM: next.inputUsdPerM,
        outputUsdPerM: next.outputUsdPerM,
        ...(next.cachedInputUsdPerM !== undefined
          ? { cachedInputUsdPerM: next.cachedInputUsdPerM }
          : {}),
      },
      reported: {
        inputUsdPerM: rate.inputUsdPerM,
        outputUsdPerM: rate.outputUsdPerM,
        ...(rate.cachedInputUsdPerM !== undefined
          ? { cachedInputUsdPerM: rate.cachedInputUsdPerM }
          : {}),
      },
    });
  }

  if (!opts.dryRun) {
    const changed = results.some((r) => r.action === "added" || r.action === "updated");
    if (changed) await saveBillingSettings({ ...billing, prices });
  }

  logger.info("billing.price_sync", {
    dryRun: Boolean(opts.dryRun),
    results: results.map((r) => ({ p: r.providerId, a: r.action })),
  });
  return results;
}
