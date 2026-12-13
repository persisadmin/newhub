import { z } from "zod";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireRole } from "@/lib/auth-helpers";
import { getDb } from "@/lib/db";
import { refreshPublishedRates } from "@/lib/services/price-refresh";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  /** Run the refresh now (reads the published images and writes the library). */
  run: z.boolean().optional(),
  /** Read the schedules but write nothing. */
  dryRun: z.boolean().optional(),
});

/**
 * GET  /api/admin/price-refresh — when the benchmark library was last refreshed.
 * POST /api/admin/price-refresh — refresh it now ({ run: true }).
 *
 * The scheduler refreshes the library weekly on its own; this endpoint is for
 * "the publisher changed the schedule today" and for checking the state.
 */
export async function GET() {
  try {
    const user = await requireUser();
    requireRole(user, "admin");
    const db = await getDb();

    const last = await db
      .collection("audit_logs")
      .find({ action: "pricing.published_rates_refreshed" })
      .sort({ timestamp: -1 })
      .limit(1)
      .toArray();

    const counts = await db
      .collection("benchmark_prices")
      .aggregate<{ _id: string; n: number; latest?: Date }>([
        { $match: { source: "QSO" } },
        { $group: { _id: "$sourceRef", n: { $sum: 1 }, latest: { $max: "$effectiveDate" } } },
        { $sort: { _id: 1 } },
      ])
      .toArray();

    return ok({
      lastRefresh: last[0]
        ? { at: last[0].timestamp, result: last[0].newValue }
        : null,
      schedules: counts.map((c) => ({ key: c._id, rows: c.n, latestEffective: c.latest ?? null })),
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, "admin");
    const raw = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return fail("Invalid request body.", 422, "VALIDATION");
    }
    if (!parsed.data.run) {
      return fail("Nothing to do — pass { \"run\": true }.", 422, "VALIDATION");
    }
    const result = await refreshPublishedRates({ dryRun: parsed.data.dryRun === true });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
