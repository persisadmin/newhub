import { ok, handleError } from "@/lib/api";
import { requireUser, requireRole } from "@/lib/auth-helpers";
import { testAllModels, testProvider } from "@/lib/services/llm/providers";
import { getLlmSettings } from "@/lib/services/llm/settings";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/settings/test — connectivity test for the LLM gateway.
 *
 * Two modes:
 *   - No body: test EVERY model in the chain, one result row per model.
 *   - { model }: test just that model (used before the key is saved).
 *
 * The key comes from the request when supplied (so an unsaved key can be
 * tested) and from the stored settings otherwise.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, "admin");

    let body: { model?: string; apiKey?: string } = {};
    try {
      const text = await req.text();
      body = text ? JSON.parse(text) : {};
    } catch {
      // An empty or unparseable body means "test everything".
    }

    // ---- test one model, with an unsaved key if one was supplied ----
    if (body.model) {
      const settings = await getLlmSettings();
      const apiKey = body.apiKey?.trim() || settings.apiKey;
      if (!apiKey) {
        return ok({ ok: false, error: "No API key is configured. Enter one before testing." });
      }
      if (!settings.baseUrl) {
        return ok({ ok: false, error: "No gateway base URL is configured (LLM_BASE_URL)." });
      }
      try {
        const r = await testProvider({ baseUrl: settings.baseUrl, apiKey, model: body.model });
        // No model id in the response — the browser only ever sees the chain id.
        return ok({
          ok: true,
          latencyMs: r.latencyMs,
          reply: r.reply.slice(0, 100),
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          cachedInputTokens: r.cachedInputTokens,
        });
      } catch (err) {
        return ok({ ok: false, error: String(err).slice(0, 300) });
      }
    }

    // ---- test every model in the chain ----
    const settings = await getLlmSettings();
    if (!settings.apiKey) {
      return ok({ ok: false, error: "No API key is configured. Set one and save first." });
    }
    if (!settings.baseUrl) {
      return ok({ ok: false, error: "No gateway base URL is configured (LLM_BASE_URL)." });
    }
    const results = await testAllModels();
    return ok({ ok: true, results });
  } catch (err) {
    return handleError(err);
  }
}
