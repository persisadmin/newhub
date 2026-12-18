import crypto from "node:crypto";
import { ok, fail, handleError } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { importTenders } from "@/lib/services/tenders";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/tenders/import — load the scraper's JSON into the database.
 *
 * Auth: the shared secret in `x-import-key`, compared in constant time. This
 * runs after the scraper and from cron, so there is no session involved.
 *
 * The import is idempotent (upsert on source + tender number) and purges rows
 * whose closing date has passed, so calling it twice is harmless and calling it
 * after a scrape is exactly what keeps the page honest.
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

    const result = await importTenders();
    return ok(result);
  } catch (err) {
    logger.error("tenders.import_failed", { error: String(err) });
    return handleError(err);
  }
}
