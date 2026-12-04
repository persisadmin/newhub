import { ObjectId } from "mongodb";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { rateLimit } from "@/lib/rate-limit";
import { claimFreeStarter, getFreeStarterPromo, isFreeStarterActive } from "@/lib/services/free-starter";

export const dynamic = "force-dynamic";

/** POST /api/free-starter/claim — activate the free Starter package once per account. */
export async function POST() {
  try {
    const user = await requireUser();
    const rl = rateLimit(`free-starter:${user.id}`, 5, 60_000);
    if (!rl.allowed) return fail("Too many attempts. Try again later.", 429, "RATE_LIMITED");

    const promo = await getFreeStarterPromo();
    if (!isFreeStarterActive(promo)) {
      return fail("Tawaran Starter percuma telah tamat.", 410, "FREE_STARTER_ENDED");
    }

    const claim = await claimFreeStarter(new ObjectId(user.id));
    return ok({ activated: true, plan: "starter", ...claim }, 201);
  } catch (err) {
    return handleError(err);
  }
}