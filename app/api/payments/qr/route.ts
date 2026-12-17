import { z } from "zod";
import QRCode from "qrcode";
import { getDb } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const schema = z.object({ providerRef: z.string().min(4).max(64) });

/**
 * POST /api/payments/qr — render a payment's QR payload as a PNG data URL.
 *
 * The payload is built server-side (lib/services/duitnow.ts) and never leaves
 * the server unrendered, so the browser bundle needs no QR library and the
 * merchant/acquirer identifiers embedded in the payload are not exposed as
 * plain text in the page source.
 *
 * Ownership is enforced: a customer can only render their own payment's QR.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const rl = rateLimit(`qr:${user.id}`, 30, 60_000);
    if (!rl.allowed) return fail("Too many requests. Try again shortly.", 429, "RATE_LIMITED");

    const { providerRef } = schema.parse(await req.json());
    const db = await getDb();
    const payment = await db.collection("payments").findOne({ providerRef });
    if (!payment || String(payment.userId) !== user.id) {
      return fail("Payment not found.", 404, "NOT_FOUND");
    }
    const payload = typeof payment.qrPayload === "string" ? payment.qrPayload : "";
    if (!payload) return fail("This payment has no QR code.", 404, "NO_QR");

    const dataUrl = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 512,
      color: { dark: "#000000", light: "#ffffff" },
    });

    return ok({ dataUrl });
  } catch (err) {
    return handleError(err);
  }
}
