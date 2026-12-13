import { ok, handleError } from "@/lib/api";
import { requireUser, requireCostAccess } from "@/lib/auth-helpers";
import { buildCostReport, currentBillingSnapshot } from "@/lib/services/cost-report";

export const dynamic = "force-dynamic";

/**
 * Admin: per-project AI cost, what the customer paid, and the margin.
 *
 * Access is any admin. The SUPER_ADMIN env var still distinguishes a super
 * admin for other purposes, but it no longer gates this data — partners asked
 * for admins to see it too.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    requireCostAccess(user);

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
