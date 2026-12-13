import { ok, handleError } from "@/lib/api";
import { requireUser, requireSuperAdmin } from "@/lib/auth-helpers";
import { buildCostReport, currentBillingSnapshot } from "@/lib/services/cost-report";

export const dynamic = "force-dynamic";

/**
 * SUPER ADMIN: per-project AI cost, what the customer paid, and the margin.
 *
 * Access is decided by the SUPER_ADMIN env var, not by the admin role — see
 * lib/auth-helpers.ts. An ordinary admin gets 403 here by design: operating the
 * app and seeing its unit economics are different privileges.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    requireSuperAdmin(user);

    const url = new URL(req.url);
    const limit = Number(url.searchParams.get("limit") ?? 200);

    const [report, billing] = await Promise.all([
      buildCostReport({ limit: Number.isFinite(limit) ? limit : 200 }),
      currentBillingSnapshot(),
    ]);

    return ok({ ...report, billing });
  } catch (err) {
    return handleError(err);
  }
}
