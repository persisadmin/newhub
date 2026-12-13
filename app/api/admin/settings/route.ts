import { z } from "zod";
import { ok, handleError } from "@/lib/api";
import { requireUser, requireRole } from "@/lib/auth-helpers";
import { getLlmSettings, saveLlmSettings } from "@/lib/services/llm/settings";
import { getBillingSettings, saveBillingSettings } from "@/lib/services/credits";
import { isMaintenanceMode, setMaintenanceMode } from "@/lib/services/maintenance";
import { getDuitNowPreview } from "@/lib/services/duitnow";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * The chain entries the admin has switched off, addressed by their chain id
 * ("ModelID02"). The browser never sees a model id, so it cannot send one:
 * the server maps the chain id back to the model it points at.
 */
const disabledChainIdSchema = z.string().min(1).max(40);

const featuresSchema = z.object({
  generateDocs: z.boolean(),
  pricingAssist: z.boolean(),
  ocrMaxPages: z.coerce.number().int().min(1).max(200),
  pricingBatchSize: z.coerce.number().int().min(1).max(100),
  drawingMaxPages: z.coerce.number().int().min(1).max(100).default(8),
  drawingTilesPerPage: z.coerce.number().int().min(1).max(24).default(8),
});

const settingsSchema = z.object({
  /** The gateway API key. */
  apiKey: z.string().max(500),
  /** Chain ids (ModelID01…) taken out of rotation. */
  disabledChainIds: z.array(disabledChainIdSchema).max(20).optional(),
  features: featuresSchema,
  billing: z
    .object({
      creditMultiplier: z.coerce.number().min(0.1).max(1000),
      usdToMyr: z.coerce.number().min(0.1).max(100),
      prices: z
        .array(
          z.object({
            providerId: z.string().min(1).max(60),
            inputUsdPerM: z.coerce.number().min(0).max(10000),
            outputUsdPerM: z.coerce.number().min(0).max(10000),
            cachedInputUsdPerM: z.coerce.number().min(0).max(10000).optional(),
          })
        )
        .max(20),
      markup: z
        .object({
          inputUsdPerM: z.coerce.number().min(0).max(10000),
          outputUsdPerM: z.coerce.number().min(0).max(10000),
        })
        .optional(),
    })
    .optional(),
  maintenance: z.boolean().optional(),
});

/** GET /api/admin/settings — current LLM chain + feature flags. Keys are masked. */
export async function GET() {
  try {
    const user = await requireUser();
    requireRole(user, "admin");
    const settings = await getLlmSettings();
    const billing = await getBillingSettings();
    const maintenance = await isMaintenanceMode();
    return ok({
      maintenance,
      duitnow: getDuitNowPreview(),
      settings: {
        // Only the chain-entry ids are sent to the browser. The gateway base
        // URL and the model ids behind each entry stay on the server: the
        // admin screen shows "ModelID01", never what it points at.
        apiKey: settings.apiKey ? "••••••••" + settings.apiKey.slice(-4) : "",
        models: settings.models.map((m) => ({
          id: m.id,
          vision: m.vision,
          enabled: m.enabled,
        })),
        features: settings.features,
      },
      billing,
    });
  } catch (err) {
    return handleError(err);
  }
}

/** PUT /api/admin/settings — replace LLM chain + feature flags. */
export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, "admin");
    const body = await req.json();
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { ok: false, error: { code: "VALIDATION", message: parsed.error.issues.map((i) => i.message).join("; ") } },
        { status: 400 }
      );
    }
    // Never overwrite a real key with the mask placeholder.
    const existing = await getLlmSettings();
    const apiKey = parsed.data.apiKey.startsWith("••••••••")
      ? existing.apiKey
      : parsed.data.apiKey;
    // The browser sends chain ids; the server resolves them to the model ids
    // that actually get taken out of rotation.
    const disabledModels = (parsed.data.disabledChainIds ?? [])
      .map((chainId) => existing.models.find((m) => m.id === chainId)?.model)
      .filter((m): m is string => Boolean(m));
    await saveLlmSettings({
      apiKey,
      features: parsed.data.features,
      disabledModels,
    });
    if (parsed.data.billing) {
      // `markup` is optional in the request (older clients omit it) but required
      // by BillingSettings — fall back to the stored value, then the default.
      const stored = await getBillingSettings();
      await saveBillingSettings({
        ...parsed.data.billing,
        markup: parsed.data.billing.markup ?? stored.markup,
      });
    }
    if (parsed.data.maintenance !== undefined) {
      await setMaintenanceMode(parsed.data.maintenance, new (await import("mongodb")).ObjectId(user.id));
    }
    await audit({
      userId: new (await import("mongodb")).ObjectId(user.id),
      action: "admin.llm_settings_updated",
      entityType: "settings",
      entityId: "llm",
      newValue: {
        hasKey: !!apiKey,
        disabledChainIds: parsed.data.disabledChainIds ?? [],
        features: parsed.data.features,
        billing: parsed.data.billing,
      },
      source: "admin",
    });
    return ok({ saved: true });
  } catch (err) {
    return handleError(err);
  }
}
