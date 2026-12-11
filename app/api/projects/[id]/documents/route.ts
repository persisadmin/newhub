import path from "path";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { ok, fail, handleError, getIp } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { hasCompCredit, getCreditBalance } from "@/lib/services/credits";
import { MIN_BALANCE_TO_PROCESS, FREE_PROJECT_MAX_PAGES } from "@/lib/packages";
import { putFile } from "@/lib/storage";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const ALLOWED_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "text/plain": ".txt",
};
const ALLOWED_EXT = [".pdf", ".docx", ".txt"];

/**
 * Count pages in a PDF without a rendering library: count `/Type /Page` objects.
 * Cheapest reliable signal for page count, and it degrades to null (unknown)
 * rather than rejecting a legitimate file if the structure is unusual.
 */
function countPdfPages(buf: Buffer): number | null {
  try {
    const text = buf.toString("latin1");
    const matches = text.match(/\/Type\s*\/Page\b/g);
    if (matches && matches.length > 0) return matches.length;
    // Dense one-line PDFs may compress object streams; fall back to /Count.
    const countMatch = text.match(/\/Count\s+(\d+)/);
    if (countMatch) {
      const n = Number.parseInt(countMatch[1], 10);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Upload a tender document (PDF / DOCX / TXT) into a project.
 *
 * The only gate is money: a balance of at least 10 credits, OR the untouched
 * complimentary credit. Over-limit documents are still uploaded (the shortfall
 * is paid from the wallet at process time), so the limits are reported here
 * rather than enforced as a refusal.
 */
export async function GET(_req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const project = await requireOwnedProject(id, user);
    const db = await getDb();
    const docs = await db
      .collection("project_documents")
      .find({ projectId: project._id })
      .sort({ type: 1 })
      .project({ _id: 1, type: 1, title: 1, filename: 1, contentType: 1, size: 1, createdAt: 1 })
      .toArray();
    return ok({ documents: docs });
  } catch (err) {
    return handleError(err);
  }
}

/** Upload a tender document (PDF / DOCX / TXT) into a project. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const rl = rateLimit(`upload:${user.id}:${getIp(req)}`, 30, 60_000);
    if (!rl.allowed) {
      return fail(`Too many uploads. Retry in ${rl.retryAfterSec}s.`, 429, "RATE_LIMITED");
    }
    const { id } = await ctx.params;
    const project = await requireOwnedProject(id, user);
    // The only gate is money (admins bypass): balance >= 10 credits, or the
    // untouched complimentary credit which covers one project in full.
    if (user.role !== "admin") {
      const [balance, comp] = await Promise.all([
        getCreditBalance(new ObjectId(user.id)),
        hasCompCredit(new ObjectId(user.id)),
      ]);
      if (!comp && balance + 1e-9 < MIN_BALANCE_TO_PROCESS) {
        return fail(
          `A balance of at least ${MIN_BALANCE_TO_PROCESS} credits is required to process a tender. ` +
            `Your balance is ${balance}. Top up in Settings to continue.`,
          402,
          "INSUFFICIENT_CREDITS"
        );
      }
    }
    const env = getEnv();

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.json(
        { ok: false, error: { code: "VALIDATION", message: "No file provided." } },
        { status: 400 }
      );
    }
    if (file.size > env.UPLOAD_MAX_BYTES) {
      return Response.json(
        { ok: false, error: { code: "VALIDATION", message: `File exceeds the ${Math.round(env.UPLOAD_MAX_BYTES / 1024 / 1024)}MB limit.` } },
        { status: 400 }
      );
    }
    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.includes(ext) && !ALLOWED_TYPES[file.type]) {
      return Response.json(
        { ok: false, error: { code: "VALIDATION", message: "Only PDF, DOCX and TXT files are supported." } },
        { status: 400 }
      );
    }

    // Page count is recorded for every PDF so the comp-credit eligibility
    // (true PDF, <= 20 pages) is decided from the document itself, not from
    // the filename or MIME type. An unreadable count stays null — it only
    // means the comp credit will not cover that document.
    const buffer = Buffer.from(await file.arrayBuffer());
    const isTruePdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
    const pageCount = isTruePdf ? countPdfPages(buffer) : null;

    await ensureIndexes();
    const db = await getDb();
    const docId = new ObjectId();
    const safeExt = ALLOWED_EXT.includes(ext) ? ext : ALLOWED_TYPES[file.type] ?? ".bin";
    const { storagePath } = await putFile(
      `uploads/${project._id.toString()}/${docId.toString()}${safeExt}`,
      buffer,
      file.type || "application/octet-stream"
    );

    const record = {
      _id: docId,
      projectId: project._id,
      userId: new ObjectId(user.id),
      filename: file.name,
      contentType: isTruePdf ? "application/pdf" : file.type || "application/octet-stream",
      sizeBytes: file.size,
      /** Parsed page count (PDF only) — drives comp-credit eligibility. */
      pageCount,
      isTruePdf,
      storagePath,
      uploadedAt: new Date(),
    };
    await db.collection("tender_documents").insertOne(record);
    await audit({
      userId: new ObjectId(user.id),
      action: "tender.uploaded",
      entityType: "tender_document",
      entityId: docId,
      newValue: { projectId: project._id.toString(), filename: file.name, sizeBytes: file.size },
      source: "api",
    });
    return ok({
      document: { ...record, _id: String(docId) },
      compCreditEligible: isTruePdf && pageCount !== null && pageCount <= FREE_PROJECT_MAX_PAGES,
      pageCount,
      maxPages: FREE_PROJECT_MAX_PAGES,
    });
  } catch (err) {
    return handleError(err);
  }
}
