import { logger } from "@/lib/logger";
import { getLlmSettings, getModelChain } from "./settings";

/**
 * LLM failover engine.
 *
 * PERSIS talks to ONE OpenAI-compatible gateway with ONE API key. The chain is
 * a list of MODEL IDS served by that gateway:
 *
 *   ModelID01 serves everything until it is exhausted, then ModelID02, and so on.
 *
 * Chain semantics (per request):
 *   - Models are tried in configured order.
 *   - Transient errors (rate limit, 5xx, network) retry in place with backoff.
 *   - Quota-exhaustion signals (insufficient balance / quota / credit) fail
 *     over to the next model immediately.
 *   - A model that fails 3 consecutive times is circuit-broken for 5 minutes.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
}

export interface ChatOptions {
  /** Set when the request includes images (OCR) — only vision-capable models are used. */
  vision?: boolean;
}

const TIMEOUT_MS = 240_000;
const MAX_IN_PLACE_RETRIES = 3;
const CIRCUIT_BREAK_THRESHOLD = 3;
const CIRCUIT_BREAK_MS = 5 * 60_000;

interface CircuitState {
  consecutiveFailures: number;
  brokenUntil: number;
}
const circuit = new Map<string, CircuitState>();

/** True when at least one provider in the chain is usable. */
export async function isLlmConfigured(): Promise<boolean> {
  return (await getLlmSettings()).models.some((m) => m.enabled && m.model);
}

/** Signals "this provider is out of quota/money" — fail over, don't retry. */
function isQuotaExhausted(status: number, body: string): boolean {
  if (status === 401 || status === 403) return true;
  if (status === 429 && /insufficient|quota|balance|exhaust|credit|limit/i.test(body)) return true;
  return /insufficient (user )?balance|quota exhausted|account (is )?(deactivated|suspended|in arrears)|no remaining credit/i.test(body);
}

function isTransient(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/**
 * A gateway error body is often an HTML error page (a 502 from an upstream
 * proxy, say). Dumping the markup into the admin screen is unreadable, so
 * pull out the message when there is one and fall back to a short summary.
 */
function summariseErrorBody(body: string): string {
  const text = body.trim();
  if (!text) return "(empty response)";
  // Try the JSON error envelope first: {"error":{"message":"…"}}.
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } | string; message?: string };
    const e = parsed.error;
    const msg = typeof e === "string" ? e : e?.message ?? parsed.message;
    if (msg) return msg.slice(0, 200);
  } catch {
    // Not JSON — fall through to the HTML check.
  }
  // An HTML page: keep the <title> if there is one, else say what it was.
  const title = /<title[^>]*>([^<]+)<\/title>/i.exec(text);
  if (title) return `${title[1].trim()} (HTML error page)`;
  if (/^\s*</.test(text)) return `HTML error page (${text.length} bytes)`;
  return text.slice(0, 200);
}

function recordFailure(id: string) {
  const s = circuit.get(id) ?? { consecutiveFailures: 0, brokenUntil: 0 };
  s.consecutiveFailures += 1;
  if (s.consecutiveFailures >= CIRCUIT_BREAK_THRESHOLD) s.brokenUntil = Date.now() + CIRCUIT_BREAK_MS;
  circuit.set(id, s);
}

function recordSuccess(id: string) {
  circuit.delete(id);
}

function isBroken(id: string): boolean {
  const s = circuit.get(id);
  if (!s) return false;
  if (s.brokenUntil > Date.now()) return true;
  if (s.brokenUntil !== 0 && s.brokenUntil <= Date.now()) circuit.delete(id); // healed
  return false;
}

interface RawUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  /** Some OpenAI-compatible gateways nest the prompt breakdown. */
  prompt_tokens_details?: { cached_tokens?: number };
}

/**
 * Per-call usage sink.
 *
 * The pipeline runs several LLM calls per project (tender info, materials, BOQ,
 * pricing assist, narrative). Each `chat()` call needs to be attributable to the
 * processing job that triggered it so the real spend can be reconciled against
 * the up-front credit estimate. The pipeline wraps its work in `withUsageContext`
 * and every successful call appends a record here.
 */
export interface UsageRecord {
  task: string;
  /** The job this call belongs to ("<projectId>:<attempt>"), set at record time. */
  jobKey?: string;
  providerId: string;
  providerName: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Subset of inputTokens the provider says were served from cache (cheaper). */
  cachedInputTokens: number;
  latencyMs: number;
  at: Date;
}

interface UsageContext {
  jobKey: string;
  records: UsageRecord[];
}

let usageContext: UsageContext | null = null;

/**
 * Run `fn` with all nested `chat()` calls recorded against `jobKey`.
 * AsyncLocalStorage would be ideal, but the pipeline is a single in-process
 * job loop, so a module-level context is sufficient and avoids a new dependency.
 */
export async function withUsageContext<T>(jobKey: string, fn: () => Promise<T>): Promise<T> {
  const previous = usageContext;
  usageContext = { jobKey, records: [] };
  try {
    return await fn();
  } finally {
    usageContext = previous;
  }
}

/** Snapshot the records collected so far in the active context (non-destructive). */
export function collectUsage(): UsageRecord[] {
  return usageContext ? [...usageContext.records] : [];
}

async function callProvider(
  target: { baseUrl: string; apiKey: string; model: string },
  messages: ChatMessage[],
  maxTokens: number
): Promise<{ text: string; usage: RawUsage | null; returnedModel: string | null }> {
  const url = `${target.baseUrl.replace(/\/$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify({ model: target.model, messages, max_completion_tokens: maxTokens }),
      signal: controller.signal,
    });
    const bodyText = await res.text();
    if (!res.ok) {
      throw Object.assign(new Error(`HTTP ${res.status}: ${summariseErrorBody(bodyText)}`), {
        status: res.status,
        quotaExhausted: isQuotaExhausted(res.status, bodyText),
        transient: isTransient(res.status),
      });
    }
    const data = JSON.parse(bodyText) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: RawUsage;
      model?: string;
    };
    const choice = data.choices?.[0] as
      | { message?: { content?: string; reasoning_content?: string }; finish_reason?: string }
      | undefined;
    const text = choice?.message?.content?.trim();
    if (!text) {
      // Reasoning-style models can exhaust a small max_tokens budget on
      // hidden reasoning and return empty content — surface that clearly.
      const reason = choice?.finish_reason === "length"
        ? "model used all tokens on reasoning; increase max tokens"
        : "provider returned an empty message";
      throw new Error(`Empty content in provider response (${reason})`);
    }
    return { text, usage: data.usage ?? null, returnedModel: data.model ?? null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send a chat request through the provider failover chain.
 * Throws only when every provider in the chain has failed.
 */
export async function chat(messages: ChatMessage[], maxTokens: number, task = "llm", opts: ChatOptions = {}): Promise<string> {
  const settings = await getLlmSettings();
  const chain = settings.models.filter(
    (m) => m.enabled && m.model && (!(opts.vision ?? false) || m.vision)
  );
  if (chain.length === 0) {
    throw new Error(
      opts.vision
        ? "No vision-capable model is configured. Add model ids to LLM_MODEL_IDS in Railway."
        : "No LLM model is configured. Add model ids to LLM_MODEL_IDS in Railway."
    );
  }
  if (!settings.apiKey) {
    throw new Error("No LLM API key is configured. Set one in Admin → LLM Settings.");
  }
  const { baseUrl, apiKey } = settings;

  const errors: string[] = [];
  for (const model of chain) {
    if (isBroken(model.id)) {
      errors.push(`${model.id}: circuit-broken`);
      continue;
    }
    let failover = false;
    for (let attempt = 0; attempt < MAX_IN_PLACE_RETRIES; attempt++) {
      try {
        const started = Date.now();
        const { text, usage, returnedModel } = await callProvider(
          { baseUrl, apiKey, model: model.model },
          messages,
          maxTokens
        );
        recordSuccess(model.id);
        const inputTokens = usage?.prompt_tokens ?? usage?.input_tokens ?? 0;
        const outputTokens = usage?.completion_tokens ?? usage?.output_tokens ?? 0;
        const cachedInputTokens = Math.min(
          inputTokens,
          usage?.prompt_tokens_details?.cached_tokens ?? 0
        );
        logger.info("llm.usage", {
          task,
          chainId: model.id,
          model: model.model,
          returnedModel,
          latencyMs: Date.now() - started,
          input: inputTokens,
          output: outputTokens,
          cached: cachedInputTokens,
        });
        // Record against the active processing job so actual spend can be
        // reconciled with the up-front credit estimate (see lib/services/usage.ts).
        if (usageContext) {
          usageContext.records.push({
            task,
            jobKey: usageContext.jobKey,
            providerId: model.id,
            providerName: model.id,
            model: returnedModel ?? model.model,
            inputTokens,
            outputTokens,
            cachedInputTokens,
            latencyMs: Date.now() - started,
            at: new Date(),
          });
        }
        return text;
      } catch (err) {
        const e = err as Error & { status?: number; quotaExhausted?: boolean; transient?: boolean };
        if (e.quotaExhausted) {
          logger.warn("llm.quota_failover", { chainId: model.id, task, error: e.message.slice(0, 200) });
          failover = true;
          break; // next model
        }
        const transient = e.transient ?? true; // network/abort errors are transient by default
        if (attempt < MAX_IN_PLACE_RETRIES - 1 && transient) {
          logger.warn("llm.retry", { chainId: model.id, task, attempt, error: e.message.slice(0, 160) });
          await sleep(1500 * (attempt + 1));
          continue;
        }
        recordFailure(model.id);
        errors.push(`${model.id}: ${e.message.slice(0, 160)}`);
        break;
      }
    }
    if (failover) continue;
  }
  throw new Error(`All LLM models failed [${errors.join(" | ")}]`);
}

/**
 * Direct call to ONE model (admin connectivity test). Returns the reply, the
 * latency and the provider-reported usage, or throws.
 *
 * The usage numbers are what the admin screen shows next to each model, so a
 * broken model can be spotted by its token counts as well as its status.
 */
export async function testProvider(target: {
  baseUrl: string;
  apiKey: string;
  model: string;
}): Promise<{
  reply: string;
  latencyMs: number;
  returnedModel: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}> {
  const started = Date.now();
  const { text, usage, returnedModel } = await callProvider(target, [
    { role: "user", content: "Reply with the single word: ok" },
  ], 128);
  const inputTokens = usage?.prompt_tokens ?? usage?.input_tokens ?? 0;
  const outputTokens = usage?.completion_tokens ?? usage?.output_tokens ?? 0;
  const cachedInputTokens = Math.min(inputTokens, usage?.prompt_tokens_details?.cached_tokens ?? 0);
  return {
    reply: text,
    latencyMs: Date.now() - started,
    returnedModel,
    inputTokens,
    outputTokens,
    cachedInputTokens,
  };
}

/**
 * Test every model in the chain against the gateway, one row per model.
 *
 * Each model is tested independently: one failure must not stop the others,
 * because the whole point of the screen is to see which model is down.
 */
export async function testAllModels(): Promise<
  Array<{
    chainId: string;
    ok: boolean;
    latencyMs: number;
    reply?: string;
    returnedModel?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
    error?: string;
  }>
> {
  const settings = await getLlmSettings();
  const chain = await getModelChain();
  if (!settings.apiKey) {
    throw new Error("No LLM API key is configured. Set one in Admin → LLM Settings.");
  }
  const { baseUrl, apiKey } = settings;

  return Promise.all(
    chain.map(async (m) => {
      try {
        const r = await testProvider({ baseUrl, apiKey, model: m.model });
        return {
          chainId: m.id,
          ok: true,
          latencyMs: r.latencyMs,
          reply: r.reply.slice(0, 100),
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          cachedInputTokens: r.cachedInputTokens,
        };
      } catch (err) {
        const e = err as Error & { status?: number };
        return {
          chainId: m.id,
          ok: false,
          latencyMs: 0,
          error: e.message.slice(0, 300),
        };
      }
    })
  );
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
