import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

/**
 * LLM gateway configuration.
 *
 * PERSIS talks to ONE OpenAI-compatible gateway with ONE API key and MANY
 * model ids. The failover chain is the ORDERED list of model ids:
 *
 *   ModelID01 serves everything until it is exhausted, then ModelID02, then
 *   ModelID03, and so on.
 *
 * Where each piece lives:
 *   - Base URL  → Railway variable `LLM_BASE_URL` (changes only on deploy).
 *   - Model ids → Railway variable `LLM_MODEL_IDS` (comma-separated, in order).
 *   - API key   → Mongo `settings` doc `_id: "llm"`, editable by an admin at
 *                 runtime via Admin → LLM Settings. The env var `LLM_API_KEY`
 *                 seeds it on first boot.
 *
 * The settings doc stores the API key, the feature flags and which models are
 * switched off. The chain itself is derived from the environment on every
 * read, so changing the Railway variable takes effect on the next deploy
 * without touching Mongo.
 *
 * This module is the single source of truth for the chain: the pipeline, the
 * price-sync and the admin screen all read it.
 */

/**
 * One entry of the failover chain: a model id served by the gateway.
 *
 * There is deliberately no per-model base URL or API key — every model in the
 * chain shares the gateway's.
 */
export interface ModelConfig {
  /** Stable id for this chain entry: "ModelID01", "ModelID02, … */
  id: string;
  /** The model id sent to the gateway, e.g. "asai/minimax-m3.1-flash". */
  model: string;
  /** Whether the gateway reports this model as able to read images. */
  vision: boolean;
  /** Whether this model takes part in the chain at all. */
  enabled: boolean;
}

export interface LlmFeatures {
  generateDocs: boolean;
  pricingAssist: boolean;
  ocrMaxPages: number;
  pricingBatchSize: number;
  /** Max drawing sheets read per tender (vision calls are billed per tile). */
  drawingMaxPages: number;
  /** Max crops read per drawing page: title + header + schedule + plan tiles. */
  drawingTilesPerPage: number;
}

export interface LlmSettings {
  /** The API key used for every model in the chain. */
  apiKey: string;
  /** The gateway base URL (from the environment — not editable here). */
  baseUrl: string;
  /** The failover chain, in order. */
  models: ModelConfig[];
  features: LlmFeatures;
}

const SETTINGS_ID = "llm";
const CACHE_TTL_MS = 30_000;

/** How many model ids the chain may hold. */
export const MAX_MODEL_IDS = 12;

let cache: { value: LlmSettings; loadedAt: number } | null = null;

/** The chain-entry id for the Nth model (1-based): ModelID01, ModelID02, … */
export function modelChainId(index: number): string {
  return `ModelID${String(index + 1).padStart(2, "0")}`;
}

/** Parse the comma-separated `LLM_MODEL_IDS` variable into an ordered list. */
export function parseModelIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Vision capability per model.
 *
 * The gateway's /models endpoint publishes `input_modalities` per model, which
 * is the authoritative answer ("image" or "file" means it can read images).
 * Until that is known, a model is assumed capable: the pipeline's vision
 * stages fail over to the next model anyway, and assuming "capable" keeps OCR
 * working on the first model rather than silently skipping every model that
 * has not been probed yet.
 */
const visionOverrides = new Map<string, boolean>();

export function setVisionCapability(model: string, capable: boolean): void {
  visionOverrides.set(model, capable);
}

export function isVisionCapable(model: string): boolean {
  return visionOverrides.get(model) ?? true;
}

/** Feature flags saved on the settings doc. */
interface StoredLlmSettings {
  apiKey?: string;
  features?: Partial<LlmFeatures>;
  /** Model ids the admin has taken out of rotation. */
  disabledModels?: string[];
}

function envSeed(): LlmSettings {
  const env = getEnv();
  const ids = parseModelIds(env.LLM_MODEL_IDS);
  return {
    apiKey: env.LLM_API_KEY ?? "",
    baseUrl: env.LLM_BASE_URL ?? "",
    models: ids.map((model, i) => ({
      id: modelChainId(i),
      model,
      vision: isVisionCapable(model),
      enabled: true,
    })),
    features: {
      generateDocs: env.KIMI_GENERATE_DOCS,
      pricingAssist: env.KIMI_PRICING_ASSIST,
      ocrMaxPages: env.KIMI_OCR_MAX_PAGES,
      pricingBatchSize: env.KIMI_PRICING_BATCH_SIZE,
      drawingMaxPages: env.DRAWING_MAX_PAGES,
      drawingTilesPerPage: env.DRAWING_TILES_PER_PAGE,
    },
  };
}

/** Defaults for feature flags added after a settings doc was first written. */
export function withFeatureDefaults(features: Partial<LlmFeatures> | undefined): LlmFeatures {
  return {
    generateDocs: features?.generateDocs ?? true,
    pricingAssist: features?.pricingAssist ?? true,
    ocrMaxPages: features?.ocrMaxPages ?? 30,
    pricingBatchSize: features?.pricingBatchSize ?? 20,
    drawingMaxPages: features?.drawingMaxPages ?? 8,
    drawingTilesPerPage: features?.drawingTilesPerPage ?? 8,
  };
}

/**
 * Build the chain from the environment, honouring the per-model "disabled"
 * list saved on the settings doc.
 *
 * The chain is derived from `LLM_MODEL_IDS` every time, so adding or removing
 * a model is a Railway-variable change (and a redeploy), not a Mongo edit.
 */
function buildChain(envModels: ModelConfig[], disabled: string[]): ModelConfig[] {
  const off = new Set(disabled);
  return envModels.map((m) => ({
    ...m,
    vision: isVisionCapable(m.model),
    enabled: !off.has(m.model),
  }));
}

export async function getLlmSettings(): Promise<LlmSettings> {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache.value;
  const db = await getDb();
  const doc = await db.collection<StoredLlmSettings>("settings").findOne({ _id: SETTINGS_ID as never });

  // The chain always comes from the environment; only the key and the flags
  // live in Mongo.
  const seeded = envSeed();
  const models = buildChain(seeded.models, doc?.disabledModels ?? []);

  if (doc) {
    // Feature flags added after the doc was written must not read as undefined.
    const value: LlmSettings = {
      apiKey: doc.apiKey || seeded.apiKey,
      baseUrl: seeded.baseUrl,
      models,
      features: withFeatureDefaults(doc.features),
    };
    cache = { value, loadedAt: Date.now() };
    return value;
  }
  // First boot: seed from env and persist so the admin page always has a doc.
  const value: LlmSettings = { ...seeded, models };
  try {
    await db.collection("settings").updateOne(
      { _id: SETTINGS_ID as never },
      { $setOnInsert: { apiKey: value.apiKey, features: value.features, disabledModels: [], updatedAt: new Date() } },
      { upsert: true }
    );
  } catch (err) {
    logger.warn("llm.settings_seed_failed", { error: String(err) });
  }
  cache = { value, loadedAt: Date.now() };
  return value;
}

export function invalidateLlmSettingsCache() {
  cache = null;
}

/**
 * The usable chain, in failover order.
 *
 * Pass vision=true to keep only models the gateway reports as able to read
 * images.
 */
export function filterChain(models: ModelConfig[], vision = false): ModelConfig[] {
  return models.filter((m) => m.enabled && m.model && (!vision || m.vision));
}

/** The chain with no filtering — used by the admin screen and price sync. */
export async function getModelChain(): Promise<ModelConfig[]> {
  return (await getLlmSettings()).models;
}

export async function getLlmFeatures(): Promise<LlmFeatures> {
  return (await getLlmSettings()).features;
}

/**
 * Save the admin-editable parts: the API key and the feature flags.
 *
 * The chain is NOT saved here — it comes from the environment. The only chain
 * state kept in Mongo is which models are disabled, so an admin can take one
 * model out of rotation without a redeploy.
 */
export async function saveLlmSettings(settings: {
  apiKey: string;
  features: LlmFeatures;
  disabledModels?: string[];
}): Promise<void> {
  const db = await getDb();
  await db.collection("settings").updateOne(
    { _id: SETTINGS_ID as never },
    {
      $set: {
        apiKey: settings.apiKey,
        features: settings.features,
        disabledModels: settings.disabledModels ?? [],
        updatedAt: new Date(),
      },
    },
    { upsert: true }
  );
  invalidateLlmSettingsCache();
}
