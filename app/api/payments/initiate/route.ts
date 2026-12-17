import { z } from "zod";
import { ObjectId } from "mongodb";
import { ok, handleError, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { rateLimit } from "@/lib/rate-limit";
import { initiatePayment, PLANS } from "@/lib/services/payment";
import { TOP_UP_OPTIONS } from "@/lib/packages";
import { CouponError } from "@/lib/services/coupons";

export const dynamic = "force-dynamic";

const topUpKeys = TOP_UP_OPTIONS.map((o) => o.key) as [string, ...string[]];

const schema = z.object({
  /** A wallet top-up id: topup10, topup20, topup30, topup50, topup100. */
  plan: z.enum(topUpKeys),
  /** Legacy clients still send it; there is no subscription, so it is ignored. */
  interval: z.enum(["monthly", "yearly"]).optional(),
  couponCode: z.string().max(40).optional(),
  /** Checkout method. Chip is the live processor; the legacy values are kept
   *  so old clients don't 422, though only chip_* is offered in the UI. */
  method: z.enum(["chip_fpx", "chip_duitnow_qr", "payhalal", "duitnow_qr", "tngd"]).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const rl = rateLimit(`pay:${user.id}`, 10, 60_000);
    if (!rl.allowed) return fail("Too many payment attempts. Try again later.", 429, "RATE_LIMITED");
    const body = schema.parse(await req.json());
    if (!(body.plan in PLANS)) return fail("Unknown top-up amount.", 422, "INVALID_TOPUP");
    const result = await initiatePayment(
      new ObjectId(user.id),
      body.plan,
      body.interval ?? "monthly",
      body.couponCode,
      body.method ?? "chip_fpx"
    );
    return ok(result, 201);
  } catch (err) {
    if (err instanceof CouponError) return fail(err.message, 400, err.code);
    return handleError(err);
  }
}
