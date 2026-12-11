import { ok, handleError } from "@/lib/api";
import { PACKAGES } from "@/lib/packages";
import { getFreeStarterPromo, isFreeStarterActive } from "@/lib/services/free-starter";

export const dynamic = "force-dynamic";

/** Public: current free Starter offer, used by the landing promo banner. */
export async function GET() {
  try {
    const promo = await getFreeStarterPromo();
    return ok({
      active: isFreeStarterActive(promo),
      endsAt: promo.endsAt,
      credits: PACKAGES.essential.credits,
      regularPriceSen: PACKAGES.essential.price,
    });
  } catch (err) {
    return handleError(err);
  }
}