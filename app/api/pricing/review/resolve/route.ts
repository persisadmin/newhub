import { z } from "zod";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { settleProjectReviewStatus } from "@/lib/services/review-status";
import { isRunning } from "@/lib/services/processing/runner";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  /**
   * "accept" keeps the price the pricing engine selected and clears the flag
   * (the human has looked and agreed). "discard" is not offered: a record
   * without a price is a real problem, so it must be priced, not waved away.
   */
  action: z.literal("accept"),
  /** Specific record ids; omit to accept every flagged record on the project. */
  recordIds: z.array(z.string()).max(500).optional(),
  /** Restrict to one project; omit to accept across all of the user's projects. */
  projectId: z.string().optional(),
});

/**
 * POST /api/pricing/review — resolve review flags in bulk.
 *
 * Reviewing a tender can mean clearing dozens of flags one at a time, and each
 * manual override only clears its own record. This accepts the currently
 * selected price for the chosen records (audited), then settles each affected
 * project from "awaiting review" to "completed" once nothing is left flagged.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Invalid request.", 400, "VALIDATION");
    const { recordIds, projectId } = parsed.data;

    await ensureIndexes();
    const db = await getDb();

    // Scope strictly to records the caller owns, via their projects.
    const ownedProjectIds = (
      await db.collection("projects").find({ userId: new ObjectId(user.id) }, { projection: { _id: 1 } }).toArray()
    ).map((p) => p._id);

    const filter: Record<string, unknown> = {
      projectId: { $in: ownedProjectIds },
      reviewFlag: { $ne: null },
    };
    if (projectId) {
      if (!ObjectId.isValid(projectId)) return fail("Invalid project.", 422, "VALIDATION");
      filter.projectId = new ObjectId(projectId);
    }
    if (recordIds?.length) {
      if (recordIds.some((r) => !ObjectId.isValid(r))) return fail("Invalid record id.", 422, "VALIDATION");
      filter._id = { $in: recordIds.map((r) => new ObjectId(r)) };
    }

    // A record with no selected price cannot be "accepted" — it needs a real
    // figure. Refuse loudly rather than completing a project with blank prices.
    const unpriced = await db.collection("pricing_records").countDocuments({
      ...filter,
      $or: [{ selectedPrice: null }, { selectedPrice: { $exists: false } }],
    });
    if (unpriced > 0) {
      return fail(
        `${unpriced} flagged item${unpriced === 1 ? " has" : "s have"} no price at all. Set a price on those first — accepting a blank price would produce an incomplete tender.`,
        422,
        "UNPRICED_ITEMS"
      );
    }

    const affected = await db
      .collection("pricing_records")
      .find(filter, { projection: { _id: 1, projectId: 1 } })
      .toArray();

    if (affected.length === 0) {
      // Nothing to clear — but the project may still be stuck; settle it anyway.
      if (projectId) await settleProjectReviewStatus(projectId, { isRunning });
      return ok({ accepted: 0, projectsSettled: [] });
    }

    const res = await db.collection("pricing_records").updateMany(filter, {
      $set: { reviewFlag: null, reviewAcceptedAt: new Date(), reviewAcceptedBy: new ObjectId(user.id), updatedAt: new Date() },
      $inc: { version: 1 },
    });

    const projectIds = [...new Set(affected.map((r) => String(r.projectId)))];
    const projectsSettled: string[] = [];
    for (const pid of projectIds) {
      const settled = await settleProjectReviewStatus(pid, { isRunning });
      if (settled.changed) projectsSettled.push(pid);
    }

    await audit({
      userId: user.id,
      action: "pricing.review_accepted",
      entityType: "pricing_record",
      entityId: projectId ?? "multiple",
      newValue: { accepted: res.modifiedCount, projectIds, projectsSettled },
      source: "api",
    });

    return ok({ accepted: res.modifiedCount, projectsSettled });
  } catch (err) {
    return handleError(err);
  }
}
