import crypto from "node:crypto";
import { z } from "zod";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { ok, fail, handleError, getIp } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { confirmAndActivate } from "@/lib/services/payment";
import { extractAmountsSen } from "@/lib/services/duitnow";
import { extractPayerName, matchByReference, matchNotification } from "@/lib/services/duitnow-match";
import { logger } from "@/lib/logger";
import type { PaymentDoc, PaymentNotificationDoc } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/payments/notify — payment-notification bridge.
 *
 * The merchant's phone (MacroDroid) forwards TNG eWallet payment-received
 * notifications here. Matching order: (1) the payment reference embedded in
 * the QR (tag 62) appearing in the notification text, (2) exact-amount match
 * against pending payments. Activates on an unambiguous match only.
 *
 * Auth: shared secret in the x-notify-key header (timing-safe compare).
 * No session is involved — the phone is not a logged-in user.
 */

const schema = z.object({
  text: z.string().min(5).max(2000),
  packageName: z.string().max(200).optional(),
  postedAt: z.string().max(60).optional(),
});

export async function POST(req: Request) {
  try {
    const rl = rateLimit(`notify:${getIp(req)}`, 60, 60_000);
    if (!rl.allowed) return fail("Rate limited.", 429, "RATE_LIMITED");

    const secret = getEnv().PAYMENT_NOTIFY_SECRET;
    if (!secret) return fail("Notification bridge is not configured.", 503, "DISABLED");
    const key = req.headers.get("x-notify-key") ?? "";
    const a = Buffer.from(key);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return fail("Invalid notify key.", 401, "UNAUTHENTICATED");
    }

    const body = schema.parse(await req.json());
    const amountsSen = extractAmountsSen(body.text);
    await ensureIndexes();
    const db = await getDb();

    let matchedPaymentId: ObjectId | undefined;
    let activated = false;
    let note = "no_amount";

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    // SCOPE THIS TO THE QR RAIL. A TNG notification carries an amount and no
    // order id, so without this filter a notification for RM 10.00 could match
    // an open Chip FPX order for RM 10.00 and credit it without the customer
    // having paid that order. The hosted rails have their own signed
    // callbacks and must never be settled by a notification.
    const pendingAll = await db
      .collection<PaymentDoc>("payments")
      .find({
        status: { $in: ["qr_presented", "initiated"] },
        method: "duitnow_qr",
        createdAt: { $gte: since },
      })
      .toArray();

    // A checkout past its expiry no longer holds a slot, so it must not be
    // eligible to match either — otherwise a late transfer for an old order
    // activates it while the customer has already been told it lapsed.
    const nowCheck = new Date();
    const pending = pendingAll.filter((p) => {
      if (p.status !== "qr_presented" && p.status !== "initiated") return false;
      if (p.expiresAt && p.expiresAt.getTime() <= nowCheck.getTime()) return false;
      return true;
    });

    // 1) Strongest signal: the payment reference appearing verbatim in the
    //    notification text.
    const byRef = matchByReference(body.text, pending);
    if (byRef) {
      matchedPaymentId = byRef._id;
      const res = await confirmAndActivate(byRef.providerRef);
      activated = res.ok;
      note = res.ok ? "matched_by_reference" : `matched_but_${res.reason}`;
    } else {
      // 2) Fallback: the amount, plus the payer's name when the notification
      //    carries one ("You received RM 50.00 from JOHN DOE"). The customer
      //    pays the EXACT listed price now, so the amount alone can be shared
      //    by two open orders — the name breaks that tie, and oldest-first
      //    settles what is left. See lib/services/duitnow-match.ts.
      const payerName = extractPayerName(body.text);
      const candidates = await db
        .collection<PaymentDoc>("payments")
        .find({ _id: { $in: pending.map((p) => p._id) } })
        .project<{ _id: ObjectId; amount: number; providerRef?: string; createdAt?: Date; userId: ObjectId }>({
          amount: 1, providerRef: 1, createdAt: 1, userId: 1,
        })
        .toArray();
      // The payer's name must be compared with the ACCOUNT HOLDER's name.
      const holders = new Map<string, string>();
      if (payerName) {
        const userIds = [...new Set(candidates.map((c) => String(c.userId)))];
        if (userIds.length) {
          const users = await db
            .collection<{ _id: ObjectId; name?: string }>("users")
            .find({ _id: { $in: userIds.map((id) => new ObjectId(id)) } })
            .project<{ _id: ObjectId; name?: string }>({ name: 1 })
            .toArray();
          for (const u of users) holders.set(String(u._id), u.name ?? "");
        }
      }
      const withNames = candidates.map((c) => ({
        ...c,
        accountHolderName: holders.get(String(c.userId)) ?? null,
      }));
      let matchedAny = false;
      for (const amountSen of amountsSen) {
        const m = matchNotification(amountSen, payerName, withNames);
        if (m.kind === "one") {
          matchedPaymentId = m.payment._id;
          const res = await confirmAndActivate(m.payment.providerRef!);
          activated = res.ok;
          note = res.ok ? `matched_by_${m.how}` : `matched_but_${res.reason}`;
          matchedAny = true;
          break;
        }
      }
      if (!matchedAny) {
        note = "no_pending_match";
        logger.warn("payment.notify_unmatched", { amountsSen, pending: pending.length, payerName });
      }
    }

    await db.collection<PaymentNotificationDoc>("payment_notifications").insertOne({
      _id: new ObjectId(),
      text: body.text.slice(0, 2000),
      packageName: body.packageName,
      postedAt: body.postedAt ? new Date(body.postedAt) : undefined,
      amountsSen,
      matchedPaymentId,
      matched: activated,
      createdAt: new Date(),
    });

    return ok({ matched: activated, note }, activated ? 200 : 202);
  } catch (err) {
    return handleError(err);
  }
}
