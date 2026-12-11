import { z } from "zod";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { startProcessing, requestCancel, isRunning } from "@/lib/services/processing/runner";
import {
  estimateProcessingCost, deductCredits, getCreditBalance,
  hasActiveSubscription, InsufficientCreditsError, getUserTier,
} from "@/lib/services/credits";
import { applyMinimumProjectCost, PACKAGES } from "@/lib/packages";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const startSchema = z.object({ documentId: z.string(), deriveBoq: z.boolean().optional() });

export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    await requireOwnedProject(id, user);
    if (isRunning(id)) return fail("Processing is already running for this project.", 409, "BUSY");
    const { documentId, deriveBoq } = startSchema.parse(await req.json());
    if (!ObjectId.isValid(documentId)) return fail("Invalid document.", 422, "VALIDATION");
    await ensureIndexes();
    const db = await getDb();
    const doc = await db.collection("tender_documents").findOne({ _id: new ObjectId(documentId), projectId: new ObjectId(id) });
    if (!doc) return fail("Document not found in this project.", 404, "NOT_FOUND");
    const last = await db.collection("processing_jobs").findOne({ projectId: new ObjectId(id) }, { sort: { attempt: -1 } });
    const attempt = (last?.attempt ?? 0) + 1;

    // --- Credit gate (server-side; admins bypass for testing) ---
    let charged: { credits: number; balanceAfter: number } | null = null;
    if (user.role !== "admin") {
      if (!(await hasActiveSubscription(new ObjectId(user.id)))) {
        return fail("An active subscription is required to process tenders. Choose a credit package in Settings.", 402, "SUBSCRIPTION_REQUIRED");
      }
      const estimate = await estimateProcessingCost({
        sizeBytes: doc.sizeBytes as number,
        contentType: (doc.contentType as string) ?? "",
        filename: doc.filename as string,
      });

      // Minimum Project Cost and the tier ceiling. A project is never charged
      // less than the tier's floor; above the ceiling the customer must upgrade
      // rather than be silently billed more than their tier allows.
      const tier = await getUserTier(new ObjectId(user.id));
      const mpc = applyMinimumProjectCost(estimate.credits, tier);
      const project = await db.collection("projects").findOne({ _id: new ObjectId(id) });
      const freeRetry = Boolean(last && last.status === "failed" && !project?.freeRetryUsed);
      // The signup offer includes exactly one project processed at no charge,
      // ONCE PER ACCOUNT. The marker lives on the subscription document, and is
      // claimed with a conditional update so two concurrent requests cannot both
      // win the free run.
      const freeClaim = freeRetry
        ? { modifiedCount: 0 }
        : await db.collection("subscriptions").updateOne(
            { userId: new ObjectId(user.id), plan: "trial", freeProjectUsedAt: { $exists: false } },
            { $set: { freeProjectUsedAt: new Date(), updatedAt: new Date() } }
          );
      const freeProject = !freeRetry && freeClaim.modifiedCount === 1;
      // Lost the race (or already used it): release nothing, just charge normally.
      if (mpc.overCap && !freeProject) {
        return fail(
          `This tender costs ${mpc.credits.toFixed(1)} credits, above the ${mpc.capCredits?.toFixed(1)}-credit limit of your ${PACKAGES[tier].name}. ` +
            `Upgrade to ${PACKAGES.full.name} to process it.`,
          402,
          "PROJECT_OVER_TIER_CAP"
        );
      }
      const chargeCredits = mpc.credits;

      if (freeRetry) {
        // One free retry per project after a failed attempt — no deduction.
        await db.collection("projects").updateOne({ _id: new ObjectId(id) }, { $set: { freeRetryUsed: true, updatedAt: new Date() } });
      } else if (freeProject) {
        // Charge nothing; mark the offer as spent so it cannot be reused.
        await db.collection("projects").updateOne(
          { _id: new ObjectId(id) },
          { $set: { freeProjectUsedAt: new Date(), updatedAt: new Date() } }
        );
        charged = { credits: 0, balanceAfter: await getCreditBalance(new ObjectId(user.id)) };
      } else {
        const balance = await getCreditBalance(new ObjectId(user.id));
        if (balance + 1e-9 < chargeCredits) {
          return fail(
            `Insufficient credits: this tender costs ${chargeCredits.toFixed(1)} credits, your balance is ${balance}. Top up in Settings.`,
            402,
            "INSUFFICIENT_CREDITS"
          );
        }
        try {
          const balanceAfter = await deductCredits(new ObjectId(user.id), chargeCredits, `Tender processing — ${doc.filename}`, {
            projectId: new ObjectId(id),
            attempt,
            meta: {
              estimatedTokensIn: estimate.estimatedTokensIn,
              estimatedTokensOut: estimate.estimatedTokensOut,
              costUsd: estimate.costUsd,
              usdToMyr: estimate.usdToMyr,
              multiplier: estimate.multiplier,
              provider: estimate.provider,
              model: estimate.model,
              documentId,
              // Provenance for the MPC rules that shaped this charge.
              tier,
              sizeBasedCredits: estimate.credits,
              minimumProjectCostCredits: mpc.minCredits,
              mpcApplied: chargeCredits > estimate.credits + 1e-9,
            },
          });
          charged = { credits: chargeCredits, balanceAfter };
        } catch (err) {
          if (err instanceof InsufficientCreditsError) {
            return fail(`Insufficient credits: need ${err.needed}, have ${err.balance}. Top up in Settings.`, 402, "INSUFFICIENT_CREDITS");
          }
          throw err;
        }
      }
    }

    await db.collection("processing_jobs").insertOne({
      projectId: new ObjectId(id), userId: new ObjectId(user.id), documentId: new ObjectId(documentId),
      attempt, stage: "document_processing", status: "running", startedAt: new Date(),
    });
    startProcessing(id, documentId, user.id, attempt, { deriveBoq: Boolean(deriveBoq) });
    await audit({ userId: user.id, action: "tender.processing_started", entityType: "project", entityId: id, newValue: { attempt, documentId, charged }, source: "api" });
    return ok({ attempt, charged }, 202);
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    await requireOwnedProject(id, user);
    const cancelled = requestCancel(id);
    if (!cancelled) return fail("No running processing job to cancel.", 409, "NOT_RUNNING");
    return ok({ cancelled: true });
  } catch (err) {
    return handleError(err);
  }
}
