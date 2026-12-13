/**
 * Weekly refresh of the published rate schedules.
 *
 * The Malaysian rate schedules published at quantitysurveyoronline.com.my are
 * republished periodically (their images carry a date in the filename). This
 * service re-reads them and refreshes the benchmark price library, so the
 * pricing engine always matches against current published rates instead of
 * whatever was loaded last time.
 *
 * It runs in-process on a weekly timer, started from the Node-bundled
 * /api/health route (see lib/services/price-refresh-scheduler.ts).
 */

import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { audit } from "@/lib/audit";
import { normaliseDescription, normaliseUnit } from "@/lib/domain/pricing/normalise";
import { SCHEDULES, readSchedule, type ExtractedRow, type ScheduleSpec } from "@/lib/services/qso-rates";

/** The source label written on every benchmark row from these schedules. */
const SOURCE = "QSO";

export interface RefreshResult {
  ranAt: Date;
  schedules: {
    key: string;
    label: string;
    rowsRead: number;
    rowsWritten: number;
    error?: string;
  }[];
  totalWritten: number;
  durationMs: number;
}

/**
 * The rate to store.
 *
 * A range (the labour schedules publish min–max) is stored as its midpoint:
 * a benchmark needs ONE number to price against, and the midpoint of the
 * published range is the fairest single figure.
 */
function priceFor(row: ExtractedRow): number | null {
  if (row.price == null) return null;
  if (row.priceMax == null) return row.price;
  return Math.round(((row.price + row.priceMax) / 2) * 100) / 100;
}

/**
 * The description stored for matching.
 *
 * The section heading is folded in so that items with the same wording under
 * different sections stay distinct, and so the matcher sees the trade context.
 */
function descriptionFor(row: ExtractedRow): string {
  const desc = row.description.replace(/\s+/g, " ").trim();
  const section = row.section?.replace(/\s+/g, " ").trim();
  // Strip the "(A) " marker — it carries no meaning, just ordering.
  const clean = section ? section.replace(/^\(\s*[A-Z0-9]+\s*\)\s*/, "").trim() : "";
  const head = clean ? `${clean} — ${desc}` : desc;
  // The REMARKS column often carries a real extra cost ("Add RM135/no for a
  // nacc window"). Fold it in so the remark is not lost — the benchmark has
  // nowhere else to keep it.
  const remarks = row.remarks?.replace(/\s+/g, " ").trim();
  if (remarks && remarks !== "—" && remarks.length > 1) {
    return `${head} (${remarks})`;
  }
  return head;
}

/** The trade a schedule belongs to, for the price category. */
function categoryFor(spec: ScheduleSpec): string {
  switch (spec.kind) {
    case "labour":
      return "labour";
    case "materials":
      return "material";
    default:
      // All-in rates and preliminaries are supply-and-install work rates.
      return "process";
  }
}

/** Turn the rows read from one schedule into benchmark price documents. */
function toBenchmarkDocs(spec: ScheduleSpec, rows: ExtractedRow[], now: Date) {
  const docs = [];
  for (const row of rows) {
    const price = priceFor(row);
    if (price == null || price <= 0) continue;
    const description = descriptionFor(row);
    if (!description) continue;
    const unit = row.unit ?? "";
    const normalisedDescription = normaliseDescription(description);
    if (!normalisedDescription) continue;
    docs.push({
      description,
      normalisedDescription,
      category: categoryFor(spec),
      unit,
      normalisedUnit: normaliseUnit(unit) ?? unit,
      price,
      currency: "MYR",
      source: SOURCE,
      sourceRef: spec.key,
      sourceItemNo: row.itemNo ?? null,
      section: row.section ?? null,
      effectiveDate: now,
      isSeedSample: false,
      createdAt: now,
    });
  }
  return docs;
}

/**
 * Refresh every schedule and update the benchmark price library.
 *
 * Rows are upserted on (source, sourceRef, section, sourceItemNo) so a weekly
 * re-run updates the rates in place instead of piling up duplicates. A
 * schedule that fails to read leaves its existing rows untouched — a bad fetch
 * must never wipe a good price list.
 */
export async function refreshPublishedRates(opts: { dryRun?: boolean } = {}): Promise<RefreshResult> {
  const started = Date.now();
  const now = new Date();
  const result: RefreshResult = { ranAt: now, schedules: [], totalWritten: 0, durationMs: 0 };

  const db = await getDb();
  const col = db.collection("benchmark_prices");

  for (const spec of SCHEDULES) {
    const entry: RefreshResult["schedules"][number] = {
      key: spec.key,
      label: spec.label,
      rowsRead: 0,
      rowsWritten: 0,
    };
    try {
      const images = await readSchedule(spec);
      const rows = images.flatMap((i) => i.rows);
      entry.rowsRead = rows.length;

      const docs = toBenchmarkDocs(spec, rows, now);
      if (!opts.dryRun) {
        for (const doc of docs) {
          await col.updateOne(
            {
              source: doc.source,
              sourceRef: doc.sourceRef,
              section: doc.section,
              sourceItemNo: doc.sourceItemNo,
            },
            { $set: doc },
            { upsert: true }
          );
        }
      }
      entry.rowsWritten = docs.length;
      result.totalWritten += docs.length;
      logger.info("qso.refresh_schedule", {
        schedule: spec.key,
        rowsRead: rows.length,
        rowsWritten: docs.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      entry.error = message.slice(0, 300);
      logger.warn("qso.refresh_schedule_failed", { schedule: spec.key, error: message.slice(0, 200) });
    }
    result.schedules.push(entry);
  }

  result.durationMs = Date.now() - started;

  if (!opts.dryRun) {
    // Audit so the admin can see when the library was last refreshed and what
    // it produced. A failed audit must not fail the refresh.
    try {
      await audit({
        userId: new ObjectId("000000000000000000000000"),
        action: "pricing.published_rates_refreshed",
        entityType: "settings",
        entityId: "benchmark_prices",
        newValue: {
          totalWritten: result.totalWritten,
          schedules: result.schedules.map((s) => ({ key: s.key, rows: s.rowsWritten, error: s.error })),
          durationMs: result.durationMs,
        },
        source: "scheduler",
      });
    } catch (err) {
      logger.warn("qso.refresh_audit_failed", { error: String(err).slice(0, 200) });
    }
  }

  logger.info("qso.refresh_done", {
    totalWritten: result.totalWritten,
    durationMs: result.durationMs,
    failures: result.schedules.filter((s) => s.error).length,
  });
  return result;
}
