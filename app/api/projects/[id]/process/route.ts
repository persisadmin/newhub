import { z } from "zod";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { startProcessing, requestCancel, isRunning } from "@/lib/services/processing/runner";
import {
  estimateProcessingCost, deductCredits, getCreditBalance,
  hasCompCredit, consumeCompCredit, InsufficientCreditsError,
} from "@/lib/services/credits";
import {
  applyMinimumProjectCost, splitProjectCharge, creditsToSen,
  MIN_BALANCE_TO_PROCESS, FREE_PROJECT_MAX_PAGES, SEN_PER_CREDIT, CREDIT_ROUNDING_STEP,
} from "@/lib/packages";
import { decideCharge } from "@/lib/services/charge-decision";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const startSchema = z.object({ documentId: z.string(), deriveBoq: z.boolean().optional() });

/** A document qualifies for the comp credit only as a true PDF of <= 20 pages. */
function qualifiesForCompCredit(doc: Record<string, unknown>): boolean {
  const pages = (doc.pageCount as number | null | undefined) ?? null;
  return String(doc.contentType ?? "") === "application/pdf" && pages !== null && pages <= FREE_PROJECT_MAX_PAGES;
}

/**
 * POST /api/projects/:id/process
 *
 * The authoritative charge. Order:
 *   1. Price the project: size-derived estimate, floored at 10 credits and
 *      rounded up to the next whole multiple of 5 credits, no ceiling.
 *   2. Apply the complimentary credit if available AND the document qualifies
 *      (true PDF, <= 20 pages).
 *   3. Take the rest from the wallet, refusing with the exact top-up needed
 *      when the balance is short.
 *
 * The comp credit is consumed only after the wallet portion is deducted, so a
 * failed deduction can never burn it.
 */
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

    // --- Charge (server-side; admins bypass for testing) ---
    let charged: {
      totalCredits: number;
      compAppliedSen: number;
      walletCredits: number;
      balanceAfter: number;
    } | null = null;

    if (user.role !== "admin") {
      const uid = new ObjectId(user.id);
      const estimate = await estimateProcessingCost({
        sizeBytes: doc.sizeBytes as number,
        contentType: (doc.contentType as string) ?? "",
        filename: doc.filename as string,
      });

      // 10-credit floor, then round up to the next multiple of 5. No ceiling.
      const priced = applyMinimumProjectCost(estimate.credits);
      const totalSen = creditsToSen(priced.credits);

      const project = await db.collection("projects").findOne({ _id: new ObjectId(id) });
      const compAvailable = await hasCompCredit(uid);
      const split = splitProjectCharge(totalSen, compAvailable && qualifiesForCompCredit(doc as Record<string, unknown>));

      // All money rules live in one tested function (scripts/check-charge-rules.ts).
      // Crucially it makes a resume of an already-charged document free, which is
      // what stops a lump-sum tender being billed twice when the user accepts the
      // derived-BOQ path after Gate 1 stopped the first run.
      const decision = decideCharge({
        isAdmin: false,
        alreadyPaidDocumentId: project?.paidProcessing ? String(project.paidDocumentId ?? "") : null,
        documentId,
        lastJobStatus: (last?.status as string | null) ?? null,
        freeRetryUsed: Boolean(project?.freeRetryUsed),
        walletCredits: split.walletCredits,
        balance: await getCreditBalance(uid),
        compApplies: compAvailable && qualifiesForCompCredit(doc as Record<string, unknown>),
      });

      if (!decision.allowed) {
        const balance = await getCreditBalance(uid);
        const short = Math.max(0, Math.round((split.walletCredits - balance) * 10) / 10);
        return fail(
          `Insufficient credits: this tender needs ${split.walletCredits.toFixed(1)} credits from your balance` +
            (split.compAppliedSen > 0 ? ` (your complimentary credit covers ${split.compAppliedSen / SEN_PER_CREDIT} credits)` : "") +
            `, and you have ${balance}. Top up ${short} credits to continue.`,
          402,
          "INSUFFICIENT_CREDITS"
        );
      }

      if (decision.reason === "already_paid") {
        // Resume of a document already charged for — no second deduction.
        charged = { totalCredits: 0, compAppliedSen: 0, walletCredits: 0, balanceAfter: await getCreditBalance(uid) };
      } else if (decision.reason === "free_retry") {
        await db.collection("projects").updateOne(
          { _id: new ObjectId(id) },
          { $set: { freeRetryUsed: true, updatedAt: new Date() } }
        );
        charged = { totalCredits: 0, compAppliedSen: 0, walletCredits: 0, balanceAfter: await getCreditBalance(uid) };
      } else if (decision.reason === "wallet") {
        try {
          const balanceAfter = await deductCredits(uid, split.walletCredits, `Tender processing — ${doc.filename}`, {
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
              sizeBasedCredits: estimate.credits,
              minimumCredits: priced.minCredits,
              minApplied: estimate.credits < priced.minCredits - 1e-9,
              roundingStep: CREDIT_ROUNDING_STEP,
              compAppliedSen: split.compAppliedSen,
            },
          });
          if (split.compAppliedSen > 0) {
            await consumeCompCredit(uid, { projectId: new ObjectId(id), attempt, appliedSen: split.compAppliedSen });
          }
          charged = { totalCredits: priced.credits, compAppliedSen: split.compAppliedSen, walletCredits: split.walletCredits, balanceAfter };
          // Remember that this document is paid for, so a Gate-1 resume (lump-sum
          // derive, retry after a mid-run error) never charges the same document twice.
          await db.collection("projects").updateOne(
            { _id: new ObjectId(id) },
            { $set: { paidProcessing: true, paidDocumentId: documentId, paidAt: new Date(), updatedAt: new Date() } }
          );
        } catch (err) {
          if (err instanceof InsufficientCreditsError) {
            const short = Math.max(0, Math.round((split.walletCredits - err.balance) * 10) / 10);
            return fail(
              `Insufficient credits: this tender needs ${split.walletCredits.toFixed(1)} credits from your balance` +
                (split.compAppliedSen > 0 ? ` (your complimentary credit covers ${split.compAppliedSen / SEN_PER_CREDIT} credits)` : "") +
                `, and you have ${err.balance}. Top up ${short} credits in Settings to continue.`,
              402,
              "INSUFFICIENT_CREDITS"
            );
          }
          throw err;
        }
      } else {
        // Fully covered by the complimentary credit.
        const consumed = await consumeCompCredit(uid, { projectId: new ObjectId(id), attempt, appliedSen: split.compAppliedSen });
        if (consumed) {
          charged = { totalCredits: 0, compAppliedSen: split.compAppliedSen, walletCredits: 0, balanceAfter: await getCreditBalance(uid) };
          await db.collection("projects").updateOne(
            { _id: new ObjectId(id) },
            { $set: { paidProcessing: true, paidDocumentId: documentId, paidAt: new Date(), updatedAt: new Date() } }
          );
        } else {
          // Lost a race: charge the wallet instead of granting it twice free.
          const balance = await getCreditBalance(uid);
          if (balance + 1e-9 < priced.credits) {
            return fail(
              `Insufficient credits: this tender needs ${priced.credits.toFixed(1)} credits, and you have ${balance}. Top up in Settings.`,
              402,
              "INSUFFICIENT_CREDITS"
            );
          }
          const balanceAfter = await deductCredits(uid, priced.credits, `Tender processing — ${doc.filename}`, {
            projectId: new ObjectId(id), attempt, meta: { documentId, sizeBasedCredits: estimate.credits },
          });
          charged = { totalCredits: priced.credits, compAppliedSen: 0, walletCredits: priced.credits, balanceAfter };
        }
      }

      // Every branch above either sets `charged` or returns a 402; reaching
      // here with no charge recorded would be a bug, so fail closed.
      if (!charged) {
        return fail(
          `A balance of at least ${MIN_BALANCE_TO_PROCESS} credits is required to process a tender.`,
          402,
          "INSUFFICIENT_CREDITS"
        );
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
