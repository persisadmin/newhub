import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, handleError } from "@/lib/api";
import { requireUser } from "@/lib/auth-helpers";
import { getCreditBalance, getActiveSubscription, listCreditHistory } from "@/lib/services/credits";
import { getFreeStarterPromo, isFreeStarterActive } from "@/lib/services/free-starter";
import { PACKAGES } from "@/lib/packages";
import { isChipConfigured } from "@/lib/services/chip";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    await ensureIndexes();
    const db = await getDb();
    const uid = new ObjectId(user.id);
    const [subscription, payments, creditBalance, active, creditHistory, freePromo, freeClaim] = await Promise.all([
      db.collection("subscriptions").findOne({ userId: uid }),
      db.collection("payments").find({ userId: uid }).sort({ createdAt: -1 }).limit(20).toArray(),
      getCreditBalance(uid),
      getActiveSubscription(uid),
      listCreditHistory(uid, 50),
      getFreeStarterPromo(),
      db.collection("free_starter_claims").findOne({ userId: uid }, { projection: { _id: 1 } }),
    ]);
    return ok({
      subscription: subscription ? { ...subscription, _id: String(subscription._id), userId: String(subscription.userId) } : null,
      subscriptionActive: active !== null,
      /** Checkout method available to the customer — Chip FPX online banking. */
      paymentMethods: {
        chip_fpx: isChipConfigured(),
      },
      creditBalance,
      freeStarter: {
        active: isFreeStarterActive(freePromo),
        endsAt: freePromo.endsAt,
        credits: PACKAGES.essential.credits,
        regularPriceSen: PACKAGES.essential.price,
      },
      freeStarterClaimed: Boolean(freeClaim),
      creditHistory: creditHistory.map((c) => ({
        _id: String(c._id), type: c.type, amount: c.amount, reason: c.reason,
        projectId: c.projectId ? String(c.projectId) : null, createdAt: c.createdAt,
        meta: c.meta ?? null,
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
