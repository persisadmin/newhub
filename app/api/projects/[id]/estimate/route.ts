import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import {
  estimateProcessingCost, getCreditBalance, hasActiveSubscription, getUserTier,
} from "@/lib/services/credits";
import { applyMinimumProjectCost, PACKAGES } from "@/lib/packages";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/:id/estimate?documentId=…
 * Pre-flight credit estimate for processing a document, plus the user's
 * balance and whether this attempt qualifies as the one free retry.
 *
 * The quoted price is the size-derived estimate raised to the customer's
 * Minimum Project Cost, and refused when it exceeds their tier ceiling — so
 * what is shown here is exactly what will be deducted.
 */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const project = await requireOwnedProject(id, user);
    const documentId = new URL(req.url).searchParams.get("documentId");
    if (!documentId || !ObjectId.isValid(documentId)) return fail("Invalid document.", 422, "VALIDATION");
    const db = await getDb();
    const doc = await db.collection("tender_documents").findOne({ _id: new ObjectId(documentId), projectId: project._id });
    if (!doc) return fail("Document not found in this project.", 404, "NOT_FOUND");

    const estimate = await estimateProcessingCost({
      sizeBytes: doc.sizeBytes as number,
      contentType: (doc.contentType as string) ?? "",
      filename: doc.filename as string,
    });

    // Small projects still cost the tier's minimum; oversized ones are refused
    // with an upgrade prompt rather than silently billed past the ceiling.
    const tier = await getUserTier(new ObjectId(user.id));
    const mpc = applyMinimumProjectCost(estimate.credits, tier);

    const subscribed = user.role === "admin" || (await hasActiveSubscription(new ObjectId(user.id)));
    const balance = await getCreditBalance(new ObjectId(user.id));

    // One free retry per project: a previous failed job and retry not yet used.
    const lastJob = await db.collection("processing_jobs").findOne({ projectId: project._id }, { sort: { attempt: -1 } });
    const freeRetry = Boolean(lastJob && lastJob.status === "failed" && !project.freeRetryUsed);
    const subscription = await db.collection("subscriptions").findOne({ userId: new ObjectId(user.id) });
    const freeProject = Boolean(
      !freeRetry &&
      subscription?.plan === "trial" &&
      !subscription.freeProjectUsedAt
    );

    return ok({
      estimate: {
        ...estimate,
        /** The charge that will actually be applied (MPC raised). */
        credits: freeProject || freeRetry ? 0 : mpc.credits,
        /** Raw size-derived figure, before the minimum was applied. */
        sizeBasedCredits: estimate.credits,
      },
      tier,
      tierName: PACKAGES[tier].name,
      minimumCredits: mpc.minCredits,
      capCredits: mpc.capCredits,
      mpcApplied: !freeProject && !freeRetry && mpc.credits > estimate.credits + 1e-9,
      overCap: mpc.overCap && !freeProject && !freeRetry,
      upgradeRequired: mpc.overCap ? PACKAGES.full.name : null,
      freeProject,
      freeProjectPdfOnly: freeProject,
      freeProjectMaxPages: 20,
      balance,
      subscribed,
      freeRetry,
      sufficient: freeProject || freeRetry || (!mpc.overCap && balance + 1e-9 >= mpc.credits),
    });
  } catch (err) {
    return handleError(err);
  }
}
