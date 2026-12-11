import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { estimateProcessingCost, getCreditBalance, hasCompCredit } from "@/lib/services/credits";
import {
  applyMinimumProjectCost, splitProjectCharge, creditsToSen,
  MIN_BALANCE_TO_PROCESS, FREE_PROJECT_MAX_PAGES, COMP_CREDIT_SEN, formatPackagePrice,
  SEN_PER_CREDIT,
} from "@/lib/packages";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Where this document sits against the comp-credit limits (true PDF, <=20 pages). */
function compCreditEligibility(doc: Record<string, unknown>) {
  const pages = (doc.pageCount as number | null | undefined) ?? null;
  const isTruePdf = String(doc.contentType ?? "") === "application/pdf";
  const withinPages = pages !== null && pages <= FREE_PROJECT_MAX_PAGES;
  return { isTruePdf, pages, withinPages, qualifying: isTruePdf && withinPages };
}

/**
 * GET /api/projects/:id/estimate?documentId=…
 *
 * Pre-flight price for processing a document, plus everything the confirmation
 * modal needs: wallet balance, whether the complimentary credit is still
 * available, how the charge splits between the two, and whether the user can
 * proceed at all.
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

    // Size-derived price, never below the RM 10 floor. No ceiling: a large
    // tender simply costs more, and the customer is shown the figure.
    const priced = applyMinimumProjectCost(estimate.credits);
    const totalSen = creditsToSen(priced.credits);

    const balance = await getCreditBalance(new ObjectId(user.id));
    const compAvailable = await hasCompCredit(new ObjectId(user.id));
    const limits = compCreditEligibility(doc as Record<string, unknown>);

    // The comp credit is applied only when the document meets its limits; an
    // over-limit document is paid from the wallet alone.
    const split = splitProjectCharge(totalSen, compAvailable && limits.qualifying);
    const walletCovered = balance + 1e-9 >= split.walletCredits;

    return ok({
      estimate: {
        ...estimate,
        /** The amount actually charged for the project, in credits. */
        credits: priced.credits,
        /** Raw size-derived figure, before the RM 10 floor. */
        sizeBasedCredits: estimate.credits,
        totalSen,
      },
      minCredits: priced.minCredits,
      minApplied: priced.credits > estimate.credits + 1e-9,
      balance,
      minBalanceToProcess: MIN_BALANCE_TO_PROCESS,
      balanceOk: Math.round((balance / SEN_PER_CREDIT) * 10) / 10 >= MIN_BALANCE_TO_PROCESS,

      /* ---- complimentary credit ---- */
      compCredit: {
        /** Still unconsumed on this account. */
        available: compAvailable,
        valueSen: COMP_CREDIT_SEN,
        valueLabel: formatPackagePrice(COMP_CREDIT_SEN),
        /** Document limits — true PDF, <= 20 pages. */
        isTruePdf: limits.isTruePdf,
        pages: limits.pages,
        maxPages: FREE_PROJECT_MAX_PAGES,
        withinPages: limits.withinPages,
        /** Whether it is being applied to THIS project. */
        applies: split.compAppliedSen > 0,
        appliedSen: split.compAppliedSen,
        appliedCredits: split.compAppliedSen / SEN_PER_CREDIT,
      },
      /** Project charge split between the comp credit and the wallet. */
      charge: {
        totalSen,
        compAppliedSen: split.compAppliedSen,
        walletCredits: split.walletCredits,
        walletSen: split.walletSen,
        coveredByComp: split.covered,
        /** Wallet is short of the shortfall — top up the difference. */
        shortfallCredits: Math.max(0, Math.round((split.walletCredits - balance) * 10) / 10),
        sufficient: walletCovered,
      },
      /** True when the user may proceed right now. */
      canProcess: walletCovered,
    });
  } catch (err) {
    return handleError(err);
  }
}
