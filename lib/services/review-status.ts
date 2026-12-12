import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { shouldSettle } from "@/lib/services/review-settle";

/**
 * Re-evaluate a project's review state and settle its status.
 *
 * The pipeline sets a project to `awaiting_review` when any pricing record
 * carries a review flag, and to `completed` when none do — but reviewing happens
 * AFTER the pipeline, so clearing a flag used to leave the project stuck on
 * `awaiting_review` forever. This closes the loop: call it after any change that
 * can resolve a flag and the project settles once nothing is left flagged.
 *
 * The decision itself is `shouldSettle` (lib/services/review-settle.ts), which is
 * covered by scripts/check-review-settle.ts.
 */
export async function settleProjectReviewStatus(
  projectId: ObjectId | string,
  opts: { isRunning?: (id: string) => boolean } = {}
): Promise<{ changed: boolean; status?: "completed"; remainingFlagged?: number }> {
  const db = await getDb();
  const pid = typeof projectId === "string" ? new ObjectId(projectId) : projectId;

  const project = await db.collection("projects").findOne({ _id: pid }, { projection: { status: 1 } });
  if (!project) return { changed: false };

  const [flaggedCount, totalRecords] = await Promise.all([
    db.collection("pricing_records").countDocuments({ projectId: pid, reviewFlag: { $ne: null } }),
    db.collection("pricing_records").countDocuments({ projectId: pid }),
  ]);

  const settle = shouldSettle({
    status: String(project.status),
    running: Boolean(opts.isRunning?.(String(pid))),
    flaggedCount,
    totalRecords,
  });

  if (!settle) return { changed: false, remainingFlagged: flaggedCount };

  // Conditional write: a concurrent runner re-opening the project must win.
  const res = await db.collection("projects").updateOne(
    { _id: pid, status: "awaiting_review" },
    { $set: { status: "completed", updatedAt: new Date() } }
  );
  if (res.modifiedCount === 0) return { changed: false, remainingFlagged: 0 };
  return { changed: true, status: "completed", remainingFlagged: 0 };
}
