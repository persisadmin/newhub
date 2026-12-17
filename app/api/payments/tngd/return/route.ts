import { NextRequest, NextResponse } from "next/server";
import { verifyAndActivate } from "@/lib/services/payment";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Browser return from the TNGD cashier page (PAY_RETURN notification URL).
 *
 * Never trusted on its own — anyone can hit this URL. We do a best-effort
 * server-side query (order/query.htm) so the happy path activates instantly,
 * and the signed notification is the authoritative fallback. The wallet page
 * then polls /api/payments/verify until the payment settles.
 */
export async function GET(request: NextRequest) {
  const ref = request.nextUrl.searchParams.get("ref") ?? "";
  const base = request.nextUrl.origin;

  if (ref) {
    try {
      await verifyAndActivate(ref);
    } catch (err) {
      logger.warn("tngd.return_verify_failed", { ref, error: String(err) });
    }
  }

  const target = new URL("/wallet", base);
  target.searchParams.set("payment", "tngd");
  if (ref) target.searchParams.set("order", ref);
  return NextResponse.redirect(target, { status: 303 });
}
