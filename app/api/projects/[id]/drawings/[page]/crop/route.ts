/**
 * GET /api/projects/:id/drawings/:page/crop?tile=p12-t3
 *
 * Re-renders the exact crop a BOQ line came from, so a reviewer can check the
 * quantity against the drawing instead of taking PERSIS's word for it.
 *
 * Rendered on demand rather than stored: a 300 DPI crop is ~1–3 MB and would
 * bloat storage, while re-rendering from the retained PDF costs milliseconds.
 */
import { getDb } from "@/lib/db";
import { handleError, fail } from "@/lib/api";
import { requireUser, requireOwnedProject } from "@/lib/auth-helpers";
import { getFile } from "@/lib/storage";
import { logger } from "@/lib/logger";
import { ObjectId } from "mongodb";
import { pdfInfo, renderCropPng, renderGrayPages, withTempPdf } from "@/lib/services/drawings/render";
import { findScheduleBand, headerBand, planTiles, titleBand } from "@/lib/services/drawings/regions";
import type { CropRect } from "@/lib/services/drawings/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; page: string }> };

export async function GET(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id, page } = await ctx.params;
    await requireOwnedProject(id, user);

    const pageNo = Number(page);
    if (!Number.isInteger(pageNo) || pageNo < 1) return fail("Invalid page number.", 422, "VALIDATION");
    const tileId = new URL(req.url).searchParams.get("tile") ?? "";

    const db = await getDb();
    const row = await db.collection("project_drawings").findOne(
      { projectId: new ObjectId(id), page: pageNo },
      { sort: { attempt: -1 } }
    );
    if (!row) return fail("No drawing read for this page.", 404, "NOT_FOUND");

    const tiles = (row.tiles ?? []) as Array<{ id: string; rect: CropRect }>;
    let rect: CropRect | null = tiles.find((t) => t.id === tileId)?.rect ?? null;

    if (!rect) {
      // Fall back to recomputing the standard crop plan, so older rows (or a
      // hand-typed tile id) still resolve to the right pixels.
      const doc = await db.collection("tender_documents").findOne({ _id: row.documentId as never, projectId: new ObjectId(id) });
      if (!doc) return fail("Source document is missing.", 404, "NOT_FOUND");
      const buf = await getFile(doc.storagePath as string);
      rect = await withTempPdf(buf, async (pdfPath) => {
        const gray = await renderGrayPages(pdfPath, { dpi: 100, firstPage: pageNo, lastPage: pageNo });
        const g = gray[0];
        const candidates: { id: string; rect: CropRect }[] = [
          { id: `p${pageNo}-t1`, rect: titleBand() },
          { id: `p${pageNo}-t2`, rect: headerBand() },
        ];
        if (g) {
          const band = findScheduleBand(g, { minRuleRows: 5 });
          if (band) candidates.push({ id: `p${pageNo}-t3`, rect: band.rect });
        }
        for (const r of planTiles({ width: g?.width ?? 1000, height: g?.height ?? 1400 })) {
          candidates.push({ id: `p${pageNo}-p${candidates.length + 1}`, rect: r });
        }
        return (candidates.find((c) => c.id === tileId) ?? candidates[candidates.length - 1]).rect;
      });
    }
    if (!rect) return fail("Crop not found.", 404, "NOT_FOUND");

    const doc = await db.collection("tender_documents").findOne({ _id: row.documentId as never, projectId: new ObjectId(id) });
    if (!doc) return fail("Source document is missing.", 404, "NOT_FOUND");
    const docBuf = await getFile(doc.storagePath as string);

    const png = await withTempPdf(docBuf, async (pdfPath) => {
      const info = await pdfInfo(pdfPath);
      return renderCropPng(pdfPath, { page: pageNo, dpi: 200, ...rect! }, info);
    });

    return new Response(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `inline; filename="${tileId || `page-${pageNo}`}.png"`,
      },
    });
  } catch (err) {
    logger.warn("drawing.crop_route_failed", { error: String(err) });
    return handleError(err);
  }
}
