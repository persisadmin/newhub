import path from "path";
import { ObjectId } from "mongodb";
import { getDb, ensureIndexes } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { ok, fail, handleError, getIp } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { audit } from "@/lib/audit";
import { hasActiveSubscription } from "@/lib/services/credits";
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
    const matches = text.match(/\/Type\s*\/Page[^s]/g);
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
 * Whether this user still has the signup offer's one free processed project.
 *
 * The marker lives on the subscription (claimed atomically by the pipeline), so
 * this must read there — reading the projects collection would leave `eligible`
 * stuck at true forever and wrongly restrict every upload to the free-project
 * limits.
 */
async function getFreeProjectState(userId: ObjectId): Promise<{ eligible: boolean }> {
  const db = await getDb();
  const sub = await db.collection("subscriptions").findOne(
    { userId },
    { projection: { plan: 1, freeProjectUsedAt: 1 } }
  );
  const eligible = sub?.plan === "trial" && !sub.freeProjectUsedAt;
  return { eligible };
}

/** List generated tender deliverables for a project. */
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
    // Uploads and scans require an active subscription (admins bypass).
    if (user.role !== "admin" && !(await hasActiveSubscription(new ObjectId(user.id)))) {
      return fail(
        "An active subscription is required to upload or scan tender documents. Choose a credit package in Settings.",
        402,
        "SUBSCRIPTION_REQUIRED"
      );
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

    // New-signup offer: one free project, and it must be a true PDF of at most
    // 20 pages. The page count is derived from the PDF's own structure, so an
    // unreadable page count is refused rather than waved through — otherwise a
    // 200-page scan could pass as "unknown" and consume the offer with an
    // expensive run.
    const buffer = Buffer.from(await file.arrayBuffer());
    const free = await getFreeProjectState(new ObjectId(user.id));
    if (free.eligible) {
      const isPdf = ext === ".pdf" || file.type === "application/pdf";
      if (!isPdf || buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
        return fail(
          "Projek percuma hanya menyokong fail PDF sebenar. Muat naik PDF, atau beli akses untuk format lain.",
          422,
          "FREE_PROJECT_PDF_ONLY"
        );
      }
      const pages = countPdfPages(buffer);
      if (pages === null) {
        return fail(
          "Kami tidak dapat membaca jumlah muka surat PDF ini untuk projek percuma. Sila muat naik PDF standard, atau beli akses.",
          422,
          "FREE_PROJECT_UNREADABLE"
        );
      }
      if (pages > 20) {
        return fail(
          `Projek percuma terhad kepada 20 muka surat (fail ini ${pages} muka surat).`,
          422,
          "FREE_PROJECT_TOO_LONG"
        );
      }
    }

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
      contentType: file.type || "application/octet-stream",
      sizeBytes: file.size,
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
    return ok({ document: { ...record, _id: String(docId) } });
  } catch (err) {
    return handleError(err);
  }
}
