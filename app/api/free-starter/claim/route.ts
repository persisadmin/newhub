import { fail, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

/**
 * POST /api/free-starter/claim — retired.
 *
 * The launch offer used to grant a free Starter package (credits + 30-day
 * access). Partners have replaced it with Essential Access, which must be
 * purchased for RM10 — there is no free-credit offer.
 *
 * Kept (rather than deleted) so a cached client or an open tab gets a clear
 * answer instead of a 404, and so the reason it is gone lives beside the code.
 */
export async function POST() {
  try {
    await requireUser();
    return fail(
      "Tawaran percuma telah dimansuhkan. Sila beli Essential Access (RM 10) untuk mula menggunakan PERSIS.",
      410,
      "FREE_OFFER_RETIRED"
    );
  } catch (err) {
    return handleError(err);
  }
}
