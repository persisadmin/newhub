import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { logger } from "@/lib/logger";
import { audit } from "@/lib/audit";
import { getFile } from "@/lib/storage";
import type { PipelineStage, ProjectDoc, ProcessingJobDoc } from "@/lib/domain/types";
import { extractText, extractTenderInfo, parseBoqLinesWithStats, normaliseItem } from "@/lib/services/extraction";
import type { ParsedBoqLine } from "@/lib/services/extraction";
import { isLlmConfigured, getLlmFeatures } from "@/lib/services/llm/kimi";
import { analyseRequirements, generateBoq, boqToParsedLines, deriveProvisionalBoq } from "@/lib/services/llm/boq-extractor";
import type { TenderManifest } from "@/lib/services/llm/boq-extractor";
import { classifyTenderDocument } from "@/lib/services/tender-classify";
import { scoreBoqQuality } from "@/lib/services/boq-quality";
import { refundCredits } from "@/lib/services/credits";
import { recordProcessingUsage } from "@/lib/services/usage";
import { withUsageContext, collectUsage } from "@/lib/services/llm/providers";
import { looksScanned, ocrPdf, type OcrResult } from "@/lib/services/ocr";

/**
 * How much of a scanned document we actually managed to read.
 *
 * Carried through to the error message: a run that stopped at the page budget
 * has not seen the whole document, and saying "no schedule found" when the
 * schedule was never read is how a user ends up chasing a parser bug that does
 * not exist.
 */
interface OcrCoverage {
  coveredPages: number;
  totalPages: number;
  truncated: boolean;
  schedulePages: number[];
}
import { generateProjectDocuments } from "@/lib/services/documents/generation";
import { extractDrawings } from "@/lib/services/drawings/extract";
import { drawingToBoqLines, mergeIntoBoq } from "@/lib/services/drawings/to-boq";
import type { DrawingExtractionSummary, DrawingPageResult } from "@/lib/services/drawings/types";

function parseDeadline(raw?: string | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}
import { priceProject } from "@/lib/services/pricing-service";

const STAGES: PipelineStage[] = [
  "document_processing",
  "text_extraction",
  "drawing_extraction",
  "tender_info_extraction",
  "material_extraction",
  "work_extraction",
  "boq_generation",
  "price_matching",
  "pricing_analysis",
  "completed",
];

// In-process job registry. Replace with a durable queue (e.g. BullMQ/Redis) when
// scaling horizontally — the service boundary stays identical.
const running = new Map<string, { cancelled: boolean }>();

async function setStage(projectId: ObjectId, stage: PipelineStage) {
  const db = await getDb();
  await db.collection<ProjectDoc>("projects").updateOne(
    { _id: projectId },
    { $set: { currentStage: stage, stageUpdatedAt: new Date() } }
  );
}

async function tick(ms = 900) {
  await new Promise((r) => setTimeout(r, ms));
}

export function requestCancel(projectId: string): boolean {
  const job = running.get(projectId);
  if (!job) return false;
  job.cancelled = true;
  return true;
}

export function isRunning(projectId: string): boolean {
  return running.has(projectId);
}

/**
 * The message shown when no BOQ line items were found.
 *
 * The point of this function is to not blame the parser for a document we did
 * not fully read. A scanned tender whose quantity schedule sits past the OCR
 * budget produces no line items — and the old message called that "unsupported
 * layout, contact support with a sample for parser tuning", which sent the
 * user chasing a bug that was really a page limit.
 */
export function noBoqLinesMessage(coverage: OcrCoverage | null, ocrUsed: boolean): string {
  if (ocrUsed && coverage && coverage.truncated) {
    return (
      `We read ${coverage.coveredPages} of ${coverage.totalPages} pages, and the pages we could not reach may ` +
      `hold the works schedule. In Malaysian tender documents the quantity schedule (SENARAI KUANTITI) usually ` +
      `sits near the back — often past the reading limit. ` +
      (coverage.schedulePages.length
        ? `Pages that looked like schedules but could not be read: ${coverage.schedulePages.join(", ")}. `
        : `No schedule pages were found in the pages we did read. `) +
      `Try uploading just the works schedule, or contact support so we can raise the reading limit for this document.`
    );
  }
  if (ocrUsed && coverage) {
    return (
      `We read all ${coverage.totalPages} pages and found no works schedule. This document may not contain a ` +
      `measurable bill of quantities (e.g. a service or supply tender), or the schedule may be a lump-sum ` +
      `scope description rather than a priced schedule — in which case use "Derive provisional BOQ".`
    );
  }
  return (
    `No BOQ line items could be extracted from this document. It may not contain a measurable works schedule ` +
    `(e.g. a service/supply tender), or the layout is unsupported — contact support with a sample for parser tuning.`
  );
}

/**
 * Refund whatever this attempt was charged, and mark the job refunded.
 *
 * Used when a run produces nothing usable. A customer must not pay for a
 * document we failed to read — and the refund is also what stops the free
 * retry logic from handing out a second free attempt on top.
 */
async function refundAttempt(opts: {
  db: Awaited<ReturnType<typeof getDb>>;
  pid: ObjectId;
  did: ObjectId;
  uid: ObjectId;
  attempt: number;
  reason: string;
  action: string;
  extra?: Record<string, unknown>;
}): Promise<number> {
  const { db, pid, did, uid, attempt, reason, action, extra } = opts;
  const chargeEntry = await db
    .collection("credit_ledger")
    .findOne({ projectId: pid, attempt, type: "deduction" }, { projection: { amount: 1 } });
  let refunded = 0;
  if (chargeEntry && typeof chargeEntry.amount === "number" && chargeEntry.amount < 0) {
    refunded = -chargeEntry.amount;
    await refundCredits(uid, refunded, `Auto-refund — ${reason}`, {
      projectId: pid,
      attempt,
      meta: { documentId: String(did) },
    });
  }
  await db.collection<ProjectDoc>("projects").updateOne(
    { _id: pid },
    {
      $set: {
        status: "draft",
        currentStage: undefined,
        degenerateRefundAt: new Date(),
        degenerateReason: reason,
        updatedAt: new Date(),
      },
    }
  );
  await db.collection<ProcessingJobDoc>("processing_jobs").updateOne(
    { projectId: pid, attempt },
    // 'refunded' (not 'failed') so the free-retry logic doesn't ALSO grant a
    // free attempt on top of the refund.
    { $set: { status: "refunded", error: reason, finishedAt: new Date() } }
  );
  await audit({
    userId: uid,
    action,
    entityType: "project",
    entityId: pid,
    newValue: { attempt, refunded, reason, ...(extra ?? {}) },
    source: "pipeline",
  });
  return refunded;
}

/** Fire-and-forget pipeline execution. Returns immediately. */
export function startProcessing(projectId: string, documentId: string, userId: string, attempt: number, opts: { deriveBoq?: boolean } = {}): void {
  const pid = new ObjectId(projectId);
  const did = new ObjectId(documentId);
  const uid = new ObjectId(userId);
  running.set(projectId, { cancelled: false });

  // Read the up-front estimate that was actually charged so the reconciliation
  // record can compare predicted vs real spend. Best-effort: a missing entry
  // (free retry, admin, refund) simply records 0 charged.
  const context = withUsageContext(`${projectId}:${attempt}`, async () => {
    try {
      return await runPipeline(pid, did, uid, attempt, opts);
    } finally {
      // Runs on success, failure and cancellation — usage is always booked.
      await reconcileUsage({ pid, did, uid, attempt });
    }
  });

  context
    .catch(async (err) => {
      logger.error("pipeline.failed", { projectId, error: String(err) });
      const db = await getDb();
      await db.collection<ProjectDoc>("projects").updateOne(
        { _id: pid },
        {
          $set: { status: "draft", currentStage: undefined, processingError: err instanceof Error ? err.message : "Processing failed. Please try again." },
          // A real failure — the free retry path takes over from here.
          $unset: { paidProcessing: "", paidDocumentId: "", paidAt: "" },
        }
      );
      await db.collection<ProcessingJobDoc>("processing_jobs").updateOne(
        { projectId: pid, attempt },
        { $set: { status: "failed", error: "Processing failed", finishedAt: new Date() } }
      );
    })
    .finally(() => running.delete(projectId));
}

/**
 * Write the estimate-vs-actual reconciliation row for this attempt.
 * Reads the deduction ledger entry to learn what the customer was charged.
 */
async function reconcileUsage(input: { pid: ObjectId; did: ObjectId; uid: ObjectId; attempt: number }): Promise<void> {
  try {
    const db = await getDb();
    const charge = await db.collection("credit_ledger").findOne(
      { projectId: input.pid, attempt: input.attempt, type: "deduction" },
      { projection: { amount: 1 } }
    );
    const creditsCharged = charge && typeof charge.amount === "number" ? -charge.amount : 0;

    const meta = charge?.meta as
      | { estimatedTokensIn?: number; estimatedTokensOut?: number }
      | undefined;

    await recordProcessingUsage({
      projectId: input.pid,
      userId: input.uid,
      documentId: input.did,
      attempt: input.attempt,
      // Only the current project's work is chargeable. The usage context is
      // process-wide and the pipeline awaits across many calls, so a
      // concurrently-running unpriced job (the weekly QSO rate refresh, an admin
      // test) would otherwise have its calls billed to whichever project
      // happened to be reconciling. Job keys are `${projectId}:${attempt}`, so
      // the split is exact.
      records: collectUsage().filter((r) => r.jobKey === `${String(input.pid)}:${input.attempt}`),
      creditsCharged,
      estimatedCredits: creditsCharged || null,
      estimatedTokensIn: meta?.estimatedTokensIn ?? null,
      estimatedTokensOut: meta?.estimatedTokensOut ?? null,
    });
  } catch (err) {
    logger.error("usage.reconcile_failed", { error: String(err) });
  }
}

async function checkCancelled(projectId: string): Promise<void> {
  if (running.get(projectId)?.cancelled) throw new Error("cancelled");
  await tick();
}

async function runPipeline(pid: ObjectId, did: ObjectId, uid: ObjectId, attempt: number, opts: { deriveBoq?: boolean } = {}): Promise<void> {
  await ensureIndexes();
  const db = await getDb();
  const key = String(pid);

  try {
    await db.collection<ProjectDoc>("projects").updateOne(
      { _id: pid },
      { $set: { status: "processing", processingError: undefined, processingStartedAt: new Date(), updatedAt: new Date() } }
    );

    // Stage 1: document processing
    await setStage(pid, "document_processing");
    await checkCancelled(key);
    const doc = await db.collection("tender_documents").findOne({ _id: did, projectId: pid });
    if (!doc) throw new Error("document not found");
    const buf = await getFile(doc.storagePath);

    // Stage 2: text extraction (+ OCR for scanned PDFs when Kimi is configured)
    await setStage(pid, "text_extraction");
    await checkCancelled(key);
    const extracted = await extractText(buf, doc.contentType, doc.filename);
    let text = extracted.text;
    let ocrUsed = false;
    /** How much of the document we actually managed to read. */
    let ocrCoverage: OcrCoverage | null = null;

    if (looksScanned(text, extracted.pageCount ?? 1)) {
      if (await isLlmConfigured()) {
        logger.info("doc.scanned_ocr", { projectId: pid.toString(), pages: extracted.pageCount });
        const ocr = await ocrPdf(buf);
        if (ocr.text.trim().length > text.trim().length) {
          text = ocr.text;
          ocrUsed = true;
          ocrCoverage = {
            coveredPages: ocr.coveredPages,
            totalPages: ocr.totalPages,
            truncated: ocr.truncated,
            schedulePages: ocr.schedulePages,
          };
          logger.info("doc.ocr_coverage", { projectId: pid.toString(), ...ocrCoverage });
        }
      } else {
        logger.warn("doc.scanned_no_ocr", { projectId: pid.toString() });
      }
    }

    // Stage 2b: drawing extraction. Many tenders bundle structural and
    // architectural sheets that carry no text layer at all; those pages are
    // classified locally (free) and read tile-by-tile with a vision model so
    // their printed quantities can reach the BOQ.
    await setStage(pid, "drawing_extraction");
    await checkCancelled(key);
    let drawingPages: DrawingPageResult[] = [];
    let drawingSummary: DrawingExtractionSummary | null = null;
    if (await isLlmConfigured()) {
      try {
        const res = await extractDrawings(buf);
        drawingPages = res.pages;
        drawingSummary = res.summary;
        if (res.pages.length) {
          await db.collection("project_drawings").deleteMany({ projectId: pid, attempt });
          await db.collection("project_drawings").insertMany(
            res.pages.map((p) => ({ ...p, projectId: pid, documentId: did, attempt, createdAt: new Date() }))
          );
          logger.info("drawing.extracted", {
            projectId: pid.toString(),
            pages: res.pages.length,
            quantities: res.summary?.quantities ?? 0,
            derived: res.summary?.derivedQuantities ?? 0,
          });
        }
      } catch (err) {
        // A drawing failure must never fail the tender run: the prose path still
        // produces a usable BOQ.
        logger.warn("drawing.extraction_failed", { projectId: pid.toString(), error: String(err) });
      }
    }

    // Stage 3: tender information extraction (regex first; LLM manifest enriches below)
    await setStage(pid, "tender_info_extraction");
    await checkCancelled(key);
    const info = extractTenderInfo(text);
    await db.collection("tender_extractions").insertOne({
      projectId: pid,
      attempt,
      ...info,
      rawTextLength: text.length,
      ocrUsed,
      extractedAt: new Date(),
    });

    if (text.trim().length < 200 && drawingPages.length === 0) {
      throw new Error(
        "Document appears to be scanned/image-only (no extractable text). " +
          "Please re-upload a text-based PDF or Word document, or configure KIMI_API_KEY to enable OCR."
      );
    }

    // Gate 1 — classify the document type (free, rule-based, no LLM).
    const classification = classifyTenderDocument(text);
    logger.info("tender.classified", { projectId: pid.toString(), type: classification.type, confidence: classification.confidence.toFixed(2), ...classification.signals });
    await db.collection<ProjectDoc>("projects").updateOne(
      { _id: pid },
      { $set: { docType: classification.type, updatedAt: new Date() } }
    );

    // Lump-sum tender without an explicit derive choice → stop here, do NOT
    // extract a junk BOQ. The user is offered the derived-BOQ path in the UI.
    if (classification.type === "lumpsum" && !opts.deriveBoq) {
      await db.collection<ProjectDoc>("projects").updateOne(
        { _id: pid },
        {
          $set: {
            status: "draft",
            lumpsumPendingChoice: true,
            currentStage: undefined,
            processingError:
              "This looks like a lump-sum tender with no measured bill of quantities. " +
              "Choose how you'd like to proceed below.",
            updatedAt: new Date(),
          },
        }
      );
      await db.collection<ProcessingJobDoc>("processing_jobs").updateOne(
        { projectId: pid, attempt },
        // Not a failure — Gate 1 intentionally stopped. 'awaiting_choice' keeps the
        // free-retry logic (which keys off status 'failed') from misfiring.
        { $set: { status: "awaiting_choice", error: "Lump-sum tender — awaiting user choice", finishedAt: new Date() } }
      );
      await audit({
        userId: uid,
        action: "tender.lumpsum_detected",
        entityType: "project",
        entityId: pid,
        newValue: { attempt, confidence: classification.confidence },
        source: "pipeline",
      });
      return;
    }

    // Stage 4/5: material & work extraction — LLM (Kimi) primary, regex fallback
    await setStage(pid, "material_extraction");
    await checkCancelled(key);
    let lines: ParsedBoqLine[] = [];
    let extractionMethod: "llm" | "regex" | "derived" | null = null;
    let manifest: TenderManifest | null = null;
    let derivedEstimated = false;

    if (await isLlmConfigured()) {
      try {
        manifest = await analyseRequirements(text);
        if (opts.deriveBoq || classification.type === "lumpsum") {
          // Lump-sum path (Option B): derive a provisional BOQ from scope + spec.
          const boq = await deriveProvisionalBoq(text, manifest);
          lines = boqToParsedLines(boq);
          extractionMethod = "derived";
          derivedEstimated = true;
          logger.info("boq.derived", { projectId: pid.toString(), items: lines.length });
        } else {
          const boq = await generateBoq(text, manifest);
          lines = boqToParsedLines(boq);
          extractionMethod = "llm";
          logger.info("boq.llm_extracted", { projectId: pid.toString(), items: lines.length });
        }
      } catch (err) {
        logger.warn("boq.llm_failed_fallback_regex", { projectId: pid.toString(), error: String(err) });
      }
    }

    if (extractionMethod === null) {
      const { items, stats } = parseBoqLinesWithStats(text);
      lines = items;
      extractionMethod = "regex";
      logger.info("boq.parse_stats", { projectId: pid.toString(), ...stats, itemsFound: items.length });
    }

    // Drawing take-off joins the BOQ here: prose lines win, drawings fill gaps
    // and add anything the prose schedule never listed.
    const drawingLines = drawingToBoqLines(drawingPages);
    if (drawingLines.length) {
      const before = lines.length;
      lines = mergeIntoBoq(lines, drawingLines) as typeof lines;
      logger.info("boq.drawing_merged", {
        projectId: pid.toString(),
        drawingLines: drawingLines.length,
        added: lines.length - before,
        total: lines.length,
      });
    }

    await db.collection("tender_extractions").updateOne(
      { projectId: pid, attempt },
      {
        $set: {
          itemsParsed: lines.length,
          extractionMethod,
          ...(manifest ? { manifest } : {}),
          ...(drawingSummary ? { drawingSummary } : {}),
        },
      }
    );

    // Enrich project with LLM manifest (falls back to regex info)
    await db.collection<ProjectDoc>("projects").updateOne(
      { _id: pid },
      {
        $set: {
          tenderTitle: manifest?.project_title ?? info.title,
          tenderNumber: manifest?.project_ref ?? info.tenderNumber,
          tenderAgency: manifest?.client ?? info.agency,
          tenderCategory: manifest?.project_type ?? info.category,
          closingDate: parseDeadline(manifest?.submission_deadline) ?? info.closingDate,
          // Past Gate 1 — clear any lump-sum pending flag.
          lumpsumPendingChoice: false,
        },
      }
    );

    if (lines.length === 0) {
      // Nothing usable came out of the document, so the charge must go back.
      // Previously this threw, leaving the customer paid for a run that
      // produced no BOQ and an error blaming the parser for a page limit.
      const reason = noBoqLinesMessage(ocrCoverage, ocrUsed);
      const refunded = await refundAttempt({
        db,
        pid,
        did,
        uid,
        attempt,
        reason,
        action: "tender.no_boq_refunded",
        extra: {
          ocrUsed,
          coveredPages: ocrCoverage?.coveredPages ?? null,
          totalPages: ocrCoverage?.totalPages ?? null,
          truncated: ocrCoverage?.truncated ?? null,
        },
      });
      await db.collection<ProjectDoc>("projects").updateOne(
        { _id: pid },
        {
          $set: {
            processingError:
              reason + (refunded > 0 ? ` You were not charged — ${refunded} credit(s) have been refunded.` : ""),
          },
        }
      );
      logger.warn("boq.no_lines", { projectId: pid.toString(), refunded, ...ocrCoverage });
      return;
    }
    await setStage(pid, "work_extraction");
    await checkCancelled(key);
    // normaliseItem is a 1:1 map, so provenance from the source line survives by
    // position (drawing rows keep their page/tile/basis for the review UI).
    const normalised = lines.map((line) => {
      const base = normaliseItem(line);
      const src = line as { source?: "text" | "drawing"; drawingRef?: unknown };
      return src.source === "drawing" && src.drawingRef
        ? { ...base, source: "drawing" as const, drawingRef: src.drawingRef }
        : base;
    });

    // Gate 2 — score the extraction quality. A degenerate result (e.g. the
    // Kajang case: a few admin clauses scraped from conditions) is NOT
    // chargeable: auto-refund and stop before pricing.
    // Derived lump-sum BOQs skip this gate (their quantities are intentionally
    // estimates; the user explicitly opted into that product). Drawing-derived
    // lines carry a real quantity with provenance, so they also earn a pass —
    // they are gated later by the drawing_derived review flag instead.
    if (!derivedEstimated && drawingLines.length === 0) {
      const quality = scoreBoqQuality({
        items: normalised.map((n) => ({ description: n.description, category: n.category, quantity: n.quantity, unit: n.unit })),
        sourceText: text,
      });
      logger.info("boq.quality", { projectId: pid.toString(), score: quality.score, degenerate: quality.degenerate, ...quality.breakdown });
      if (quality.degenerate) {
        const reason = quality.reasons.slice(0, 2).join("; ") || "extraction quality too low";
        const refunded = await refundAttempt({
          db,
          pid,
          did,
          uid,
          attempt,
          reason,
          action: "tender.degenerate_refunded",
          extra: { score: quality.score },
        });
        await db.collection<ProjectDoc>("projects").updateOne(
          { _id: pid },
          {
            $set: {
              processingError:
                `We couldn't extract a usable bill of quantities from this document (${reason}). ` +
                (refunded > 0 ? `You were not charged — ${refunded} credit(s) have been refunded.` : "You were not charged."),
            },
          }
        );
        return;
      }
    }

    // Stage 6: BOQ generation
    await setStage(pid, "boq_generation");
    await checkCancelled(key);
    await db.collection("boq_items").deleteMany({ projectId: pid });
    if (normalised.length) {
      await db.collection("boq_items").insertMany(
        normalised.map((n) => ({ ...n, projectId: pid, ...(derivedEstimated ? { estimated: true } : {}), createdAt: new Date() }))
      );
    }

    // Stage 7/8: price matching + pricing analysis
    await setStage(pid, "price_matching");
    await checkCancelled(key);
    await setStage(pid, "pricing_analysis");
    const { priced, flagged } = await priceProject(uid, pid);

    // Stage 9: veteran-contractor strategy narrative (LLM; non-fatal on failure)
    await setStage(pid, "strategy_narrative");
    await checkCancelled(key);
    if (await isLlmConfigured()) {
      try {
        const { generateStrategyNarrative } = await import("@/lib/services/llm/strategy-narrative");
        const narrative = await generateStrategyNarrative(text, manifest);
        await db.collection<ProjectDoc>("projects").updateOne(
          { _id: pid },
          { $set: { strategyNarrative: narrative, strategyNarrativeAt: new Date() } }
        );
        logger.info("strategy.generated", { projectId: pid.toString(), words: narrative.split(/\s+/).length });
        // Studio-quality audio via Qwen TTS (non-fatal; browser speech remains the fallback)
        try {
          const { synthesizeToFiles } = await import("@/lib/services/tts");
          const parts = await synthesizeToFiles(pid.toString(), narrative);
          await db.collection<ProjectDoc>("projects").updateOne(
            { _id: pid },
            { $set: { strategyAudioParts: parts } }
          );
          logger.info("tts.generated", { projectId: pid.toString(), parts });
        } catch (ttsErr) {
          logger.warn("tts.failed", { projectId: pid.toString(), error: String(ttsErr) });
        }
      } catch (narrErr) {
        logger.warn("strategy.failed", { projectId: pid.toString(), error: String(narrErr) });
      }
    }

    // Stage 10: generate tender deliverable documents (BOQ xlsx, SOW, specs, etc.)
    await setStage(pid, "document_generation");
    await checkCancelled(key);
    const { generated, failed } = await generateProjectDocuments(uid, pid, text, manifest);
    if (generated.length) {
      logger.info("docs.generated", { projectId: pid.toString(), count: generated.length, failed });
    }

    // Done
    await setStage(pid, "completed");
    await db.collection<ProjectDoc>("projects").updateOne(
      { _id: pid },
      {
        $set: { status: flagged > 0 ? "awaiting_review" : "completed", updatedAt: new Date() },
        // The run finished, so the document is no longer "paid but unfinished".
        // A later re-process of the same project is a new charge.
        $unset: { paidProcessing: "", paidDocumentId: "", paidAt: "" },
      }
    );
    await db.collection<ProcessingJobDoc>("processing_jobs").updateOne(
      { projectId: pid, attempt },
      { $set: { status: "completed", stage: "completed", finishedAt: new Date() } }
    );
    await audit({
      userId: uid,
      action: "tender.processed",
      entityType: "project",
      entityId: pid,
      newValue: { attempt, itemsExtracted: normalised.length, priced, flagged },
      source: "pipeline",
    });
  } catch (err) {
    if (String(err).includes("cancelled")) {
      await db.collection<ProjectDoc>("projects").updateOne(
        { _id: pid },
        {
          $unset: { paidProcessing: "", paidDocumentId: "", paidAt: "" },
          $set: { status: "draft", currentStage: undefined },
        }
      );
      await db.collection<ProcessingJobDoc>("processing_jobs").updateOne(
        { projectId: pid, attempt },
        { $set: { status: "cancelled", finishedAt: new Date() } }
      );
      await audit({
        userId: uid,
        action: "tender.processing_cancelled",
        entityType: "project",
        entityId: pid,
        source: "pipeline",
      });
      return;
    }
    throw err;
  }
}
