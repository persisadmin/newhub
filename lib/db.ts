import { MongoClient, Db, Document } from "mongodb";
import { getEnv } from "./env";

declare global {
  // eslint-disable-next-line no-var
  var __persisMongo: Promise<MongoClient> | undefined;
}

function clientPromise(): Promise<MongoClient> {
  if (global.__persisMongo) return global.__persisMongo;
  const uri = getEnv().MONGODB_URI;
  const client = new MongoClient(uri, { maxPoolSize: 10 });
  global.__persisMongo = client.connect();
  return global.__persisMongo;
}

export async function getDb(): Promise<Db> {
  const client = await clientPromise();
  return client.db(getEnv().MONGODB_DB);
}

export async function col<T extends Document>(name: string) {
  const db = await getDb();
  return db.collection<T>(name);
}

let indexesEnsured = false;

/**
 * Idempotent index bootstrap, called lazily on first DB use in the server process.
 *
 * The credit_ledger unique index is created here rather than alongside the
 * others, because the database already carries a NON-unique index on the same
 * key from before the guard existed. Mongo refuses to create a unique index
 * while a plain one exists on the same fields, so the old one is dropped
 * first — and its drop is allowed to fail, since on a fresh database there is
 * nothing to drop.
 */
export async function ensureIndexes(): Promise<void> {
  if (indexesEnsured) return;
  indexesEnsured = true;
  const db = await getDb();

  // Replace the legacy non-unique (paymentId, type) index with a unique one.
  try {
    const existing = await db.collection("credit_ledger").indexes();
    const legacy = existing.filter((i) => {
      const key = i.key ?? {};
      return key.paymentId === 1 && key.type === 1 && !i.unique;
    });
    for (const idx of legacy) {
      if (idx.name) await db.collection("credit_ledger").dropIndex(idx.name);
    }
  } catch {
    // No index yet (fresh database) — nothing to drop.
  }

  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true }),
    db.collection("projects").createIndex({ userId: 1, status: 1 }),
    db.collection("projects").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("tender_documents").createIndex({ projectId: 1 }),
    db.collection("tender_extractions").createIndex({ projectId: 1, attempt: -1 }),
    db.collection("boq_items").createIndex({ projectId: 1 }),
    // Drawing pages read per attempt, with their crops and take-off quantities.
    db.collection("project_drawings").createIndex({ projectId: 1, attempt: 1 }),
    db.collection("pricing_records").createIndex({ projectId: 1 }),
    db.collection("pricing_records").createIndex({ itemId: 1 }, { unique: true }),
    db.collection("pricing_records").createIndex({ projectId: 1, reviewFlag: 1 }),
    db.collection("benchmark_prices").createIndex({ normalisedDescription: 1 }),
    db.collection("benchmark_prices").createIndex({ normalisedUnit: 1 }),
    // Weekly refresh upserts on the natural key of a published rate row.
    db.collection("benchmark_prices").createIndex(
      { source: 1, sourceRef: 1, section: 1, sourceItemNo: 1 },
      { name: "published_rate_key" }
    ),
    db.collection("contractor_prices").createIndex({ userId: 1, normalisedDescription: 1 }),
    db.collection("payments").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ providerRef: 1 }, { unique: true }),
    db.collection("payments").createIndex({ status: 1, amount: 1 }),
    db.collection("free_starter_claims").createIndex({ userId: 1 }, { unique: true }),
    // One complimentary tender credit per account, granted at registration.
    db.collection("comp_credits").createIndex({ userId: 1 }, { unique: true }),
    db.collection("payment_notifications").createIndex({ createdAt: -1 }),
    // Public tender listing. The unique key makes the scraper's import
    // idempotent on (source, tender number); the other two serve the page's
    // default sort and its category filter chips.
    db.collection("tenders").createIndex({ source: 1, noTender: 1 }, { unique: true }),
    db.collection("tenders").createIndex({ closingDateIso: 1, noTender: 1 }),
    db.collection("tenders").createIndex({ kategori: 1, closingDateIso: 1 }),
    // Coupon names are reusable across non-overlapping windows — drop the old
    // unique index (no-op once dropped) and keep a plain lookup index.
    db.collection("coupons").dropIndex("code_1").catch(() => {}),
    db.collection("coupons").createIndex({ code: 1, createdAt: -1 }),
    // Expired coupons are physically removed by Mongo's TTL reaper, so the
    // admin coupon list never shows dead offers.
    db.collection("coupons").createIndex({ endsAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection("audit_logs").createIndex({ entityType: 1, entityId: 1, timestamp: -1 }),
    db.collection("audit_logs").createIndex({ userId: 1, timestamp: -1 }),
    db.collection("password_resets").createIndex({ tokenHash: 1 }),
    db.collection("password_resets").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection("processing_jobs").createIndex({ projectId: 1, attempt: -1 }),
    db.collection("project_documents").createIndex({ projectId: 1, type: 1 }),
    db.collection("credit_ledger").createIndex({ userId: 1, createdAt: -1 }),
    // One grant per payment. Without this, a notification arriving while the
    // checkout screen's verify poll is in flight can call grantCredits twice
    // for the same payment and hand out the credits twice. Rows with no
    // paymentId (comp credits, manual adjustments) are exempt via the partial
    // filter, so they are not collapsed into one another.
    db.collection("credit_ledger").createIndex(
      { paymentId: 1, type: 1 },
      { unique: true, partialFilterExpression: { paymentId: { $type: "objectId" } } }
    ),
    db.collection("price_submissions").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("price_submissions").createIndex({ kind: 1, status: 1 }),
    db.collection("issues").createIndex({ updatedAt: -1 }),
    db.collection("issue_comments").createIndex({ issueId: 1, createdAt: 1 }),
    // Helpline chat: one thread per user; 14-day retention after last activity.
    db.collection("support_threads").createIndex({ userId: 1 }, { unique: true }),
    db.collection("support_threads").createIndex({ lastMessageAt: -1 }),
    db.collection("support_threads").createIndex({ lastMessageAt: 1 }, { expireAfterSeconds: 14 * 24 * 60 * 60 }),
    db.collection("support_messages").createIndex({ threadId: 1, createdAt: 1 }),
    db.collection("support_messages").createIndex({ createdAt: 1 }, { expireAfterSeconds: 14 * 24 * 60 * 60 }),
  ]);
}
