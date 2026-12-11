import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { HttpError } from "@/lib/api";
import { getDb, ensureIndexes } from "@/lib/db";
import { audit } from "@/lib/audit";
import { PACKAGES } from "@/lib/packages";
import { getActiveSubscription } from "@/lib/services/credits";
import { activatePayment } from "@/lib/services/payment";
import type { PaymentDoc } from "@/lib/domain/types";

/**
 * Free Starter launch offer.
 *
 * While active, any account without an existing paid/trial subscription can
 * claim the Starter package once: 30 credits + a 30-day subscription at RM 0.
 * The end date is admin-editable; null means "until further notice".
 */

export interface FreeStarterPromo {
  enabled: boolean;
  /** null = no announced end date yet. */
  endsAt: Date | null;
  updatedAt?: Date;
}

const SETTINGS_ID = "free_starter";
const CLAIMS = "free_starter_claims";
const CACHE_TTL_MS = 15_000;

let cache: { value: FreeStarterPromo; loadedAt: number } | null = null;

export async function getFreeStarterPromo(): Promise<FreeStarterPromo> {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache.value;
  const fallback: FreeStarterPromo = { enabled: false, endsAt: null };
  try {
    const db = await getDb();
    const doc = await db.collection("settings").findOne({ _id: SETTINGS_ID as never });
    if (!doc) return fallback;
    const d = doc as unknown as { enabled?: unknown; endsAt?: unknown; updatedAt?: Date };
    const value: FreeStarterPromo = {
      enabled: Boolean(d.enabled),
      endsAt: d.endsAt ? new Date(d.endsAt as string | Date) : null,
      updatedAt: d.updatedAt,
    };
    cache = { value, loadedAt: Date.now() };
    return value;
  } catch {
    return fallback;
  }
}

export function isFreeStarterActive(promo: FreeStarterPromo | null): boolean {
  if (!promo?.enabled) return false;
  if (!promo.endsAt) return true;
  return Date.now() <= new Date(promo.endsAt).getTime();
}

export async function saveFreeStarterPromo(
  input: { enabled: boolean; endsAt: Date | null },
  adminId: ObjectId
): Promise<void> {
  const db = await getDb();
  const now = new Date();
  await db.collection("settings").updateOne(
    { _id: SETTINGS_ID as never },
    {
      $set: {
        enabled: input.enabled,
        endsAt: input.endsAt,
        updatedAt: now,
        updatedBy: adminId,
      },
    },
    { upsert: true }
  );
  cache = null;
  await audit({
    userId: adminId,
    action: "admin.free_starter_updated",
    entityType: "settings",
    entityId: SETTINGS_ID,
    newValue: { enabled: input.enabled, endsAt: input.endsAt },
    source: "admin",
  });
}

export interface FreeStarterClaim {
  endsAt: Date;
  credits: number;
}

/**
 * Claim the free Starter package for a user. One claim per account, ever.
 * A user with an active trial may convert it; a user already on a paid plan
 * cannot downgrade themselves by claiming the free package.
 */
export async function claimFreeStarter(userId: ObjectId): Promise<FreeStarterClaim> {
  const promo = await getFreeStarterPromo();
  if (!isFreeStarterActive(promo)) {
    throw new HttpError(410, "Tawaran Starter percuma telah tamat.", "FREE_STARTER_ENDED");
  }

  await ensureIndexes();
  const db = await getDb();

  const active = await getActiveSubscription(userId);
  if (active && active.plan !== "trial") {
    throw new HttpError(409, "Anda sudah mempunyai langganan aktif.", "ALREADY_SUBSCRIBED");
  }

  const existing = await db.collection(CLAIMS).findOne({ userId });
  if (existing) {
    throw new HttpError(409, "Tawaran Starter percuma sudah ditebus untuk akaun ini.", "ALREADY_CLAIMED");
  }

  const now = new Date();
  try {
    await db.collection(CLAIMS).insertOne({
      userId,
      plan: "essential",
      promoEndsAt: promo.endsAt,
      claimedAt: now,
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      throw new HttpError(409, "Tawaran Starter percuma sudah ditebus untuk akaun ini.", "ALREADY_CLAIMED");
    }
    throw err;
  }

  const paymentDoc = {
    userId,
    plan: "essential",
    interval: "monthly",
    amount: 0,
    currency: "MYR",
    status: "initiated",
    provider: "free_starter",
    providerRef: `FREE-${crypto.randomBytes(8).toString("hex").toUpperCase()}`,
    baseAmount: 0,
    createdAt: now,
    updatedAt: now,
  } as PaymentDoc;

  try {
    const inserted = await db.collection<PaymentDoc>("payments").insertOne(paymentDoc);
    await activatePayment({ ...paymentDoc, _id: inserted.insertedId }, { sendReceipt: false });
    await audit({
      userId,
      action: "free_starter.claimed",
      entityType: "settings",
      entityId: SETTINGS_ID,
      newValue: {
        plan: "essential",
        credits: PACKAGES.essential.credits,
        priceSen: 0,
        promoEndsAt: promo.endsAt,
      },
      source: "promo",
    });
  } catch (err) {
    // Let the customer retry if activation failed. The claim row is inserted
    // first so two concurrent clicks cannot both reach activation.
    await db.collection(CLAIMS).deleteOne({ userId }).catch(() => undefined);
    throw err;
  }

  return {
    endsAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    credits: PACKAGES.essential.credits,
  };
}