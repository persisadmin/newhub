import { getDb } from "@/lib/db";
import { ok } from "@/lib/api";
import { startSupportSweepScheduler } from "@/lib/support";
import { startPriceRefreshScheduler } from "@/lib/services/price-refresh-scheduler";

export const dynamic = "force-dynamic";

// This route is Node-bundled (it imports mongodb), so it's a reliable place to
// boot the in-process schedulers. The starter is idempotent, so repeated health
// hits are cheap no-ops after the first.
startSupportSweepScheduler();
// Weekly refresh of the published rate schedules.
startPriceRefreshScheduler();

export async function GET() {
  let db = "down";
  try {
    await (await getDb()).command({ ping: 1 });
    db = "up";
  } catch {
    db = "down";
  }
  return ok({ status: db === "up" ? "healthy" : "degraded", db, ts: new Date().toISOString() });
}