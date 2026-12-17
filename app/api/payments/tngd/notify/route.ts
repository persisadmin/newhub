import { NextRequest } from "next/server";
import { handleTngdNotification } from "@/lib/services/payment";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

function plain(text: string, status = 200): Response {
  return new Response(text, { status, headers: { "Content-Type": "text/plain" } });
}

/**
 * TNGD payment notification (`alipayplus.acquiring.*` callback).
 *
 * Body is the Alipay+ envelope `{ response, signature }`; the signature is
 * RSA-SHA256 over PHP's json_encode(response). TNGD expects the literal text
 * `SUCCESS` back on a 200; anything else is treated as not received and
 * retried. We read the body as TEXT because the signature covers raw bytes.
 */
export async function POST(request: NextRequest) {
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return plain("FAILED", 400);
  }
  if (!rawBody) return plain("FAILED", 400);
  try {
    const result = await handleTngdNotification(rawBody, request.headers.get("x-signature"));
    if (result.outcome === "ok") return plain("SUCCESS");
    if (result.outcome === "rejected" || result.outcome === "not_configured") {
      logger.warn("tngd.callback_rejected", { outcome: result.outcome, message: result.message });
      return plain("FAILED", 401);
    }
    // not_found / failed / amount_mismatch: logged and stored, but tell TNGD
    // the delivery was received so it does not retry a terminal outcome.
    logger.warn("tngd.callback_negative", { outcome: result.outcome, message: result.message });
    return plain("SUCCESS");
  } catch (err) {
    logger.error("tngd.callback_error", { error: String(err) });
    return plain("FAILED", 500);
  }
}
