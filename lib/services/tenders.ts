import { getDb, ensureIndexes } from "@/lib/db";
import { logger } from "@/lib/logger";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Public tender listing.
 *
 * The scraper writes `tenders_kkr_myprocurement.json` outside the app tree. This
 * module loads that file into MongoDB so the web app can query it, and serves
 * the public page from the database rather than from the CSV — a 664-row JSON
 * read per request would be wasteful and cannot be sorted or filtered in the
 * database.
 *
 * The import is idempotent on `no_tender` + `source`, so re-running it updates
 * existing rows rather than duplicating them.
 */

export interface TenderRecord {
  _id?: unknown;
  /** Portal's own tender/project number. Unique together with `source`. */
  noTender: string;
  source: string;
  projectName: string;
  agency: string;
  ministry?: string;
  /** Normalised category: Kerja | Bekalan | Perkhidmatan | ... */
  kategori: string;
  kategoriPerolehan?: string;
  kodBidang?: string;
  /** Full Bidang/Kelas/Kepala/Sub-Kepala string, when the detail page has it. */
  bidangPenuh?: string;
  closingDateIso: string;
  daysToClose: number;
  hargaIndikatif?: string;
  hargaDokumen?: string;
  gredCidb?: string;
  jenisTender?: string;
  tarafKelayakan?: string;
  tarafBumiputera?: string;
  lawatanTapak?: string;
  taklimatTapak?: string;
  sourceUrl?: string;
  documentUrl?: string;
  /** When this row was last written from the scraped file. */
  importedAt: Date;
}

const COLLECTION = "tenders";

/** Where the scraper leaves its merged output. Overridable for deployment. */
function sourcePath(): string {
  return (
    process.env.TENDERS_JSON_PATH ||
    path.resolve(process.cwd(), "..", "myprocurement", "out", "tenders_kkr_myprocurement.json")
  );
}

interface RawTender {
  source?: string;
  no_tender?: string;
  project_name?: string;
  agency?: string;
  ministry?: string;
  kategori?: string;
  kategori_perolehan?: string;
  kod_bidang?: string;
  bidang_penuh?: string;
  closing_date_iso?: string;
  days_to_close?: number | string;
  harga_indikatif?: string;
  harga_dokumen?: string;
  gred_cidb?: string;
  jenis_tender?: string;
  taraf_kelayakan?: string;
  taraf_bumiputera?: string;
  lawatan_tapak?: string;
  taklimat_tapak?: string;
  source_url?: string;
  document_url?: string;
}

function toRecord(r: RawTender, now: Date): TenderRecord | null {
  const noTender = (r.no_tender || "").trim();
  const closingDateIso = (r.closing_date_iso || "").trim();
  const projectName = (r.project_name || "").trim();
  // A row without a number, a title or a closing date is not usable on a
  // public page.
  if (!noTender || !closingDateIso || !projectName) return null;

  const days = Number(r.days_to_close);
  return {
    noTender,
    source: (r.source || "").trim(),
    projectName,
    agency: (r.agency || "").trim(),
    ministry: (r.ministry || "").trim() || undefined,
    kategori: (r.kategori || "").trim(),
    kategoriPerolehan: (r.kategori_perolehan || "").trim() || undefined,
    kodBidang: (r.kod_bidang || "").trim() || undefined,
    bidangPenuh: (r.bidang_penuh || "").trim() || undefined,
    closingDateIso,
    daysToClose: Number.isFinite(days) ? days : 0,
    hargaIndikatif: (r.harga_indikatif || "").trim() || undefined,
    hargaDokumen: (r.harga_dokumen || "").trim() || undefined,
    gredCidb: (r.gred_cidb || "").trim() || undefined,
    jenisTender: (r.jenis_tender || "").trim() || undefined,
    tarafKelayakan: (r.taraf_kelayakan || "").trim() || undefined,
    tarafBumiputera: (r.taraf_bumiputera || "").trim() || undefined,
    lawatanTapak: (r.lawatan_tapak || "").trim() || undefined,
    taklimatTapak: (r.taklimat_tapak || "").trim() || undefined,
    sourceUrl: (r.source_url || "").trim() || undefined,
    documentUrl: (r.document_url || "").trim() || undefined,
    importedAt: now,
  };
}

export interface ImportResult {
  read: number;
  kept: number;
  skipped: number;
  importedAt: string;
  cutoffDate?: string;
}

/**
 * Load the scraper's JSON into the database.
 *
 * Rows already in the past are dropped: the page must never advertise a tender
 * a contractor can no longer bid on. Stale rows from an earlier import are
 * deleted afterwards, so removing a tender upstream removes it here too.
 */
export async function importTenders(): Promise<ImportResult> {
  const raw = await readFile(sourcePath(), "utf-8");
  return storeTenders(JSON.parse(raw));
}

/**
 * Import from a payload pushed by the scraper.
 *
 * In production the scraper runs on a different machine from the app, so the
 * merged JSON arrives in the request body rather than on disk.
 */
export async function importTendersFromPayload(payload: unknown): Promise<ImportResult> {
  if (!payload || typeof payload !== "object") {
    throw new Error("Import payload must be an object with a tenders array");
  }
  return storeTenders(payload);
}

/** Shared write path: normalise, upsert idempotently, purge what has closed. */
async function storeTenders(payload: unknown): Promise<ImportResult> {
  await ensureIndexes();
  const db = await getDb();
  const parsed = payload as { tenders?: RawTender[]; merged_at?: string; cutoff_date?: string };
  const rows = parsed.tenders ?? [];

  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const records: TenderRecord[] = [];
  let skipped = 0;

  for (const r of rows) {
    const rec = toRecord(r, now);
    if (!rec || rec.closingDateIso < todayIso) {
      skipped++;
      continue;
    }
    records.push(rec);
  }

  if (records.length) {
    // Idempotent on (source, noTender) so a re-import updates instead of
    // duplicating. ordered:false keeps going when two rows collide.
    const ops = records.map((rec) => ({
      updateOne: {
        filter: { source: rec.source, noTender: rec.noTender },
        update: { $set: rec },
        upsert: true,
      },
    }));
    await db.collection<TenderRecord>(COLLECTION).bulkWrite(ops, { ordered: false });
  }

  // Drop anything that has closed since the last import.
  const purge = await db
    .collection<TenderRecord>(COLLECTION)
    .deleteMany({ closingDateIso: { $lt: todayIso } });

  logger.info("tenders.imported", {
    read: rows.length,
    kept: records.length,
    skipped,
    purged: purge.deletedCount,
  });

  return {
    read: rows.length,
    kept: records.length,
    skipped,
    importedAt: now.toISOString(),
    cutoffDate: parsed.cutoff_date,
  };
}

/**
 * Days until closing, computed from the date rather than read from the row.
 *
 * `daysToClose` is written at import time. Between imports it silently goes
 * stale — a tender imported on Monday still says "3 days left" on Friday. Every
 * reader therefore recomputes from `closingDateIso`, which is an absolute date
 * and cannot drift.
 */
export function daysUntil(closingDateIso: string): number {
  const todayIso = new Date().toISOString().slice(0, 10);
  const a = Date.UTC(
    Number(todayIso.slice(0, 4)),
    Number(todayIso.slice(5, 7)) - 1,
    Number(todayIso.slice(8, 10)),
  );
  const b = Date.UTC(
    Number(closingDateIso.slice(0, 4)),
    Number(closingDateIso.slice(5, 7)) - 1,
    Number(closingDateIso.slice(8, 10)),
  );
  return Math.round((b - a) / 86_400_000);
}

/** Recompute the day count on a row read from the database. */
function freshen<T extends { closingDateIso: string; daysToClose: number }>(t: T): T {
  return { ...t, daysToClose: daysUntil(t.closingDateIso) };
}

export interface TenderQuery {
  q?: string;
  kategori?: string;
  negeri?: string;
  gred?: string;
  sort?: "closing" | "value";
  page?: number;
  perPage?: number;
}

export interface TenderPage {
  tenders: TenderRecord[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
}

/** Search the listing. Text match is a case-insensitive regex over three fields. */
export async function listTenders(opts: TenderQuery = {}): Promise<TenderPage> {
  const db = await getDb();
  const page = Math.max(1, opts.page ?? 1);
  const perPage = Math.min(50, Math.max(5, opts.perPage ?? 20));

  const filter: Record<string, unknown> = {
    closingDateIso: { $gte: new Date().toISOString().slice(0, 10) },
  };

  if (opts.kategori) filter.kategori = opts.kategori;

  if (opts.q) {
    // Escape regex metacharacters — the query is user input.
    const safe = opts.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 80);
    const rx = { $regex: safe, $options: "i" };
    filter.$or = [{ projectName: rx }, { agency: rx }, { ministry: rx }, { noTender: rx }];
  }

  if (opts.gred) {
    // "G5" should match "G5" and "G5, G6, G7" but not "G50".
    filter.gredCidb = { $regex: `(^|,\\s*)${opts.gred.replace(/[^G0-9]/gi, "")}\\b`, $options: "i" };
  }

  // Typed explicitly: a union of two literal objects confuses the driver's
  // Sort parameter, which wants a single index signature.
  const sort: Record<string, 1 | -1> =
    opts.sort === "value" ? { hargaIndikatif: -1 } : { closingDateIso: 1, noTender: 1 };

  const coll = db.collection<TenderRecord>(COLLECTION);
  const [tenders, total] = await Promise.all([
    coll.find(filter).sort(sort).skip((page - 1) * perPage).limit(perPage).toArray(),
    coll.countDocuments(filter),
  ]);

  return {
    tenders: tenders.map(freshen),
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

/** Category counts, for the filter chips. */
export async function tenderFacets(): Promise<Array<{ kategori: string; count: number }>> {
  const db = await getDb();
  const rows = await db
    .collection<TenderRecord>(COLLECTION)
    .aggregate<{ _id: string; count: number }>([
      { $match: { closingDateIso: { $gte: new Date().toISOString().slice(0, 10) } } },
      { $group: { _id: "$kategori", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ])
    .toArray();
  return rows.map((r) => ({ kategori: r._id || "Lain-lain", count: r.count }));
}

/** Closing within N days — powers the ticker strip and the featured panel. */
export async function trendingTenders(limit = 12): Promise<TenderRecord[]> {
  const db = await getDb();
  // Filter on the DATE, not the stored day count, so the window is correct
  // even when the last import was days ago.
  const in21 = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .collection<TenderRecord>(COLLECTION)
    .find({
      closingDateIso: { $gte: new Date().toISOString().slice(0, 10), $lte: in21 },
    })
    .sort({ closingDateIso: 1 })
    .limit(limit)
    .toArray();
  return rows.map(freshen);
}

export async function tenderStats(): Promise<{ total: number; closingSoon: number; lastImport: Date | null }> {
  const db = await getDb();
  const todayIso = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const coll = db.collection<TenderRecord>(COLLECTION);
  const [total, closingSoon, latest] = await Promise.all([
    coll.countDocuments({ closingDateIso: { $gte: todayIso } }),
    coll.countDocuments({ closingDateIso: { $gte: todayIso, $lte: in7 } }),
    coll.find().sort({ importedAt: -1 }).limit(1).next(),
  ]);
  return { total, closingSoon, lastImport: latest?.importedAt ?? null };
}
