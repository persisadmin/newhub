import crypto from "node:crypto";
import { ok, fail, handleError } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { importTendersFromPayload, importTenders } from "@/lib/services/tenders";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/tenders/import — load tenders into the database.
 *
 * Two ways to use it, because the scraper does not run on the same machine as
 * the app:
 *
 *  1. **Push the data in the request** (used in production). The scraper POSTs
 *     the merged JSON as the body. This is the normal path — Railway has no
 *     `myprocurement/` directory, so a local-file read would always fail there.
 *
 *  2. **Read a local file** (body omitted). Only works where the scraper's
 *     output lives beside the app; useful for a local run or a single-box
 *     deployment.
 *
 * Auth: the shared secret in `x-import-key`, compared in constant time. There
 * is no session — the caller is a cron job or the scraper.
 */
export async function POST(req: Request) {
  try {
    const secret = getEnv().TENDERS_IMPORT_SECRET;
    if (!secret) {
      return fail("Tender import is not configured.", 503, "DISABLED");
    }

    const key = req.headers.get("x-import-key") ?? "";
    const a = Buffer.from(key);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return fail("Invalid import key.", 401, "UNAUTHENTICATED");
    }

    const body = await req.text();
    const trimmed = body.trim();

    // A pushed payload wins over the local file. The scraper's merged output is
    // ~650KB, which is well inside the platform's request body limit.
    if (trimmed && trimmed !== "{}") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return fail("The request body is not valid JSON.", 422, "BAD_PAYLOAD");
      }
      const result = await importTendersFromPayload(parsed);
      return ok(result);
    }

    // No body: fall back to reading the file beside the app.
    const result = await importTenders();
    return ok(result);
  } catch (err) {
    logger.error("tenders.import_failed", { error: String(err) });
    return handleError(err);
  }
}
