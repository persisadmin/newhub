import { z } from "zod";

const schema = z.object({
  NEXTAUTH_URL: z.string().url().default("http://localhost:3000"),
  NEXTAUTH_SECRET: z.string().min(16),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().default("persis"),
  /** Comma-separated emails of extra support staff (besides all admins) who can
   * answer the Helpline chat and receive new-message email notifications. */
  SUPPORT_EMAILS: z.string().optional(),
  PRICE_OFF_BENCHMARK_THRESHOLD_PCT: z.coerce.number().default(25),
  PRICE_MATCH_CONFIDENCE_THRESHOLD: z.coerce.number().default(0.6),
  PRICE_HYBRID_STRATEGY: z.string().default("weighted_average"),
  PRICE_HYBRID_CONTRACTOR_WEIGHT: z.coerce.number().min(0).max(1).default(0.6),
  UPLOAD_MAX_BYTES: z.coerce.number().default(20 * 1024 * 1024),
  // Object storage (S3 / Cloudflare R2) for durable file persistence across
  // deploys. When S3_BUCKET + credentials are set, files are stored remotely;
  // otherwise the app falls back to local disk (ephemeral on Railway).
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  /** Custom endpoint for S3-compatible stores, e.g. https://<accountid>.r2.cloudflarestorage.com */
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  TNG_PROVIDER: z.string().default("mock"),
  TNG_MERCHANT_ID: z.string().optional(),
  TNG_WEBHOOK_SECRET: z.string().optional(),
  TNG_MOCK_AUTO_VERIFY: z.coerce.boolean().default(false),
  // CHIP In Asia (CHIP Collect) hosted checkout — FPX online banking + DuitNow
  // QR. Active only when both CHIP_SECRET_KEY and CHIP_BRAND_ID are set
  // (merchant portal → Developers → API keys / Brand ID).
  CHIP_SECRET_KEY: z.string().optional(),
  CHIP_BRAND_ID: z.string().optional(),
  /** API base — override only for a sandbox endpoint. Defaults to the live gate. */
  CHIP_BASE_URL: z.string().url().optional(),
  /** Optional PEM used to verify signed callbacks; otherwise fetched + cached from GET /public_key/. */
  CHIP_PUBLIC_KEY: z.string().optional(),
  /** Whitelists (comma-separated) per checkout option. Defaults: fpx / duitnow_qr. */
  CHIP_FPX_METHODS: z.string().optional(),
  CHIP_DUITNOW_METHODS: z.string().optional(),
  PAYHALAL_APP_ID: z.string().optional(),
  /** App key from the dashboard (distinct from app id) — used only in the reconciliation hash. */
  PAYHALAL_APP_KEY: z.string().optional(),
  PAYHALAL_APP_SECRET: z.string().optional(),
  /** Merchant email — required by PayHalal's transaction reconciliation API. */
  PAYHALAL_MERCHANT_ID: z.string().optional(),
  /** Explicit override. When unset, the mode is inferred from the app id prefix (live-… → live). */
  PAYHALAL_MODE: z.enum(["live", "uat"]).optional(),
  // DuitNow QR bridge (phone-notification reconciliation)
  DUITNOW_STATIC_QR: z.string().optional(), // decoded payload of the existing merchant QR
  DUITNOW_ACQUIRER_ID: z.string().optional(),
  DUITNOW_QR_ID: z.string().optional(),
  DUITNOW_MERCHANT_NAME: z.string().optional(),
  DUITNOW_MERCHANT_CITY: z.string().optional(),
  PAYMENT_NOTIFY_SECRET: z.string().optional(), // shared secret for the MacroDroid notify endpoint
  // Touch 'n Go eWallet web acquiring (TNGD alipayplus.acquiring.*) — the rail
  // where TNGD issues a per-order cashier URL with the amount already set.
  // Credentials come from TNGD onboarding; sandbox is api-sd.tngdigital.com.my.
  TNGD_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  TNGD_API_BASE: z.string().url().optional(),
  TNGD_CLIENT_ID: z.string().optional(),
  TNGD_CLIENT_SECRET: z.string().optional(),
  TNGD_MERCHANT_ID: z.string().optional(),
  TNGD_PRODUCT_CODE: z.string().optional(),
  /** Merchant RSA private key (PKCS#8 PEM or bare base64) used to sign requests. */
  TNGD_PRIVATE_KEY: z.string().optional(),
  /** TNGD RSA public key (PEM or bare base64) used to verify responses/notifications. */
  TNGD_PUBLIC_KEY: z.string().optional(),
  // ---------------------------------------------------------------------
  // LLM gateway. ONE base URL, ONE API key, MANY model ids — the failover
  // chain is a list of model ids served by the same gateway.
  //
  // The base URL and the model ids are Railway variables (they change only on
  // deploy, so they belong in the environment). The API KEY is the one piece
  // the admin can rotate at runtime, via Admin → LLM Settings.
  // ---------------------------------------------------------------------
  /** OpenAI-compatible gateway base URL. */
  LLM_BASE_URL: z.string().url().optional(),
  /**
   * Comma-separated model ids, in order: the first becomes ModelID01, and so on.
   *
   * Currently a single id is set on purpose — cost per project is being
   * established, and one model keeps that figure unambiguous. Additional ids
   * form a failover chain; the billing price table must list every entry.
   */
  LLM_MODEL_IDS: z.string().optional(),
  /** Seed API key used when no key has been saved on the settings doc yet. */
  LLM_API_KEY: z.string().optional(),
  // LLM extraction (OCR of scanned PDFs, BOQ extraction, pricing assist).
  KIMI_OCR_MAX_PAGES: z.coerce.number().int().positive().default(30),
  KIMI_GENERATE_DOCS: z.coerce.boolean().default(true),
  KIMI_PRICING_ASSIST: z.coerce.boolean().default(true),
  KIMI_PRICING_BATCH_SIZE: z.coerce.number().int().positive().default(20),
  /** Drawing reading: how many drawing sheets to read per tender. */
  DRAWING_MAX_PAGES: z.coerce.number().int().positive().default(8),
  /** Drawing reading: crops read per sheet (title, header, schedule, plan tiles). */
  DRAWING_TILES_PER_PAGE: z.coerce.number().int().positive().default(8),
  /** Comma-separated emails granted the admin role automatically (OAuth users). */
  ADMIN_EMAILS: z.string().optional(),
  /**
   * Comma-separated emails allowed to see cost and margin reporting.
   *
   * Deliberately SEPARATE from ADMIN_EMAILS: ordinary admins operate the app
   * (users, prices, settings) but do not see what the AI costs or what the
   * business earns. Listing an email here is the only way in, and it is
   * additive — a super admin is always also an admin.
   */
  SUPER_ADMIN: z.string().optional(),
  // Transactional email (Resend). When unset, emails are logged server-side only.
  RESEND_API_KEY: z.string().optional(),
  /** Verified sender, e.g. "PERSIS <noreply@persis.my>". Defaults to Resend's onboarding address. */
  EMAIL_FROM: z.string().optional(),
  // Strategy briefing TTS (Google Gemini) — separate from the LLM gateway.
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_TTS_MODEL: z.string().default("gemini-3.8-flash-tts"),
  /**
   * The voice reads the Site Strategy Briefing, which is written in Malay.
   *
   * "Kore" was the original default — an English-language voice reading
   * Malay text, which sounded wrong. `ms-my-advisor-1` is a Malaysian (ms-MY)
   * voice from Penang / Alor Setar; it is the only two voices in the Extended
   * Voice Library with a Malay accent. The other is `ms-my-concierge-1`
   * (male, Kuching / Kota Kinabalu).
   */
  GEMINI_TTS_VOICE: z.string().default("ms-my-advisor-1"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Lazily validated environment — safe to import during build. */
export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      "Invalid environment configuration: " +
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
    );
  }
  cached = parsed.data;
  return cached;
}
