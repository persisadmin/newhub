import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { ok, fail, handleError } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { estimateProcessingCost, getCreditBalance, hasCompCredit } from "@/lib/services/credits";
import {
  applyMinimumProjectCost, splitProjectCharge, creditsToSen,
  MIN_BALANCE_TO_PROCESS, FREE_PROJECT_MAX_PAGES, COMP_CREDIT_SEN,
  SEN_PER_CREDIT, CREDIT_ROUNDING_STEP,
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

    // Size-derived price, floored at 10 credits and rounded up to the next
    // whole multiple of 5. No ceiling: a large tender simply costs more, and
    // the customer is shown the figure.
    const priced = applyMinimumProjectCost(estimate.credits);
    const totalSen = creditsToSen(priced.credits);

    const balance = await getCreditBalance(new ObjectId(user.id));
    const compAvailable = await hasCompCredit(new ObjectId(user.id));
    const limits = compCreditEligibility(doc as Record<string, unknown>);

    // Already paid for this document (Gate 1 stopped a lump-sum tender before
    // the BOQ was built). Resuming must not charge again, so quote zero and let
    // the confirm button read "resume".
    const alreadyPaid = Boolean(
      (project as { paidProcessing?: boolean }).paidProcessing &&
      String((project as { paidDocumentId?: ObjectId }).paidDocumentId ?? "") === documentId
    );

    // The comp credit is applied only when the document meets its limits; an
    // over-limit document is paid from the wallet alone.
    const split = splitProjectCharge(totalSen, compAvailable && limits.qualifying);
    const walletCovered = alreadyPaid || balance + 1e-9 >= split.walletCredits;

    // Customer-facing price only. The raw size-derived figure (estimate.credits),
    // the USD cost, the credit multiplier, the token counts and the provider /
    // model names are admin-only diagnostics: they stay in the ledger (which the
    // admin usage screen reads) and are never sent to the browser.
    return ok({
      estimate: {
        /** The amount actually charged for the project, in credits. */
        credits: priced.credits,
        totalSen,
      },
      minCredits: priced.minCredits,
      /** True only when the raw estimate was BELOW the 10-credit floor. */
      minApplied: estimate.credits < priced.minCredits - 1e-9,
      /** True when the charge was rounded up to the next multiple of 5. */
      roundedUp: priced.credits > estimate.credits + 1e-9,
      /** Every charge is a whole multiple of this many credits. */
      roundingStep: CREDIT_ROUNDING_STEP,
      balance,
      minBalanceToProcess: MIN_BALANCE_TO_PROCESS,
      balanceOk: Math.round((balance / SEN_PER_CREDIT) * 10) / 10 >= MIN_BALANCE_TO_PROCESS,

      /* ---- complimentary credit ---- */
      compCredit: {
        /** Still unconsumed on this account. */
        available: compAvailable,
        valueSen: COMP_CREDIT_SEN,
        /** Value in credits — the comp credit is money against the charge. */
        valueCredits: COMP_CREDIT_SEN / SEN_PER_CREDIT,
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
      /** Already paid for this document — resuming costs nothing. */
      alreadyPaid,
      /** Project charge split between the comp credit and the wallet. */
      charge: {
        totalSen,
        compAppliedSen: alreadyPaid ? 0 : split.compAppliedSen,
        walletCredits: alreadyPaid ? 0 : split.walletCredits,
        walletSen: alreadyPaid ? 0 : split.walletSen,
        coveredByComp: alreadyPaid || split.covered,
        /** Wallet is short of the shortfall — top up the difference. */
        shortfallCredits: alreadyPaid ? 0 : Math.max(0, Math.round((split.walletCredits - balance) * 10) / 10),
        sufficient: walletCovered,
      },
      /** True when the user may proceed right now. */
      canProcess: walletCovered,
    });
  } catch (err) {
    return handleError(err);
  }
}
