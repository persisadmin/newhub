import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { getCreditBalance, listCreditHistory, hasCompCredit } from "@/lib/services/credits";
import { isChipConfigured } from "@/lib/services/chip";
import { isDuitNowConfigured } from "@/lib/services/duitnow";
import { isTngdConfigured } from "@/lib/services/tngd";
import { TOP_UP_OPTIONS, MIN_BALANCE_TO_PROCESS, COMP_CREDIT_SEN, PROJECT_MIN_CHARGE_SEN } from "@/lib/packages";

export const dynamic = "force-dynamic";

/**
 * GET /api/subscription — the customer's wallet state.
 *
 * The URL is unchanged so existing clients keep working, but there is no
 * subscription any more: this returns the credit balance, the complimentary
 * credit's availability, the top-up denominations on sale and payment history.
 */
export async function GET() {
  try {
    const user = await requireUser();
    await ensureIndexes();
    const db = await getDb();
    const uid = new ObjectId(user.id);
    const [payments, creditBalance, creditHistory, compAvailable, compDoc] = await Promise.all([
      db.collection("payments").find({ userId: uid }).sort({ createdAt: -1 }).limit(20).toArray(),
      getCreditBalance(uid),
      listCreditHistory(uid, 50),
      hasCompCredit(uid),
      db.collection("comp_credits").findOne({ userId: uid }),
    ]);

    return ok({
      /** There is no subscription; kept null so older clients render cleanly. */
      subscription: null,
      subscriptionActive: false,
      /** Checkout methods available to the customer. */
      paymentMethods: {
        chip_fpx: isChipConfigured(),
        /** Touch 'n Go / DuitNow QR, matched by notification bridge. */
        duitnow_qr: isDuitNowConfigured(),
        /** Touch 'n Go web acquiring (TNGD): TNGD's cashier sets the amount. */
        tngd: isTngdConfigured(),
      },
      creditBalance,
      /** Balance alone is enough to process a tender. */
      canProcess: creditBalance + 1e-9 >= MIN_BALANCE_TO_PROCESS,
      minBalanceToProcess: MIN_BALANCE_TO_PROCESS,
      projectMinChargeSen: PROJECT_MIN_CHARGE_SEN,
      /** Wallet top-ups on sale (RM 10 / 20 / 30 / 50 / 100). */
      topUps: TOP_UP_OPTIONS.map((o) => ({ key: o.key, price: o.price, credits: o.credits, label: o.label })),
      /** The one free tender bundled at registration. */
      compCredit: {
        available: compAvailable,
        valueSen: COMP_CREDIT_SEN,
        usedAt: (compDoc?.usedAt as Date | null | undefined) ?? null,
      },
      /** @deprecated alias kept for older settings screens. */
      freeStarterClaimed: Boolean(compDoc?.usedAt),
      creditHistory: creditHistory.map((c) => ({
        _id: String(c._id), type: c.type, amount: c.amount, reason: c.reason,
        projectId: c.projectId ? String(c.projectId) : null, createdAt: c.createdAt,
        // The ledger meta carries the provider/model behind the call. That is
        // an internal diagnostic — the customer sees the credit movement, not
        // which model served it.
        meta: c.meta
          ? {
              estimatedTokensIn: c.meta.estimatedTokensIn,
              estimatedTokensOut: c.meta.estimatedTokensOut,
              costUsd: c.meta.costUsd,
              multiplier: c.meta.multiplier,
              sizeBasedCredits: c.meta.sizeBasedCredits,
              minimumCredits: c.meta.minimumCredits,
              minApplied: c.meta.minApplied,
              roundingStep: c.meta.roundingStep,
              compAppliedSen: c.meta.compAppliedSen,
            }
          : null,
      })),
      payments: payments.map((p) => ({
        _id: String(p._id), plan: p.plan, interval: p.interval, amount: p.amount, currency: p.currency,
        status: p.status, createdAt: p.createdAt, providerRef: p.providerRef,
      })),
    });
  } catch (err) {
    return handleError(err);
  }
}
