/**
 * The rule that decides whether a project's review state settles to "completed".
 *
 * Extracted as a pure function so scripts/check-review-settle.ts can assert it.
 * The pipeline writes `awaiting_review` when any pricing record carries a flag,
 * but reviewing happens afterwards — so something has to re-evaluate the project
 * once the last flag is cleared. This is that decision.
 */
export type ProjectStatusLike = "draft" | "processing" | "awaiting_review" | "completed" | "archived";

export interface SettleInput {
  status: ProjectStatusLike | string;
  /** A pipeline run is in progress and owns the status. */
  running: boolean;
  /** Pricing records still carrying a review flag. */
  flaggedCount: number;
  /** Total pricing records on the project. */
  totalRecords: number;
}

export function shouldSettle(input: SettleInput): boolean {
  // Only a project that finished processing and is waiting on a human can settle.
  if (input.status !== "awaiting_review") return false;
  // A live run owns the status; don't fight it.
  if (input.running) return false;
  // Something is still flagged — the human isn't done.
  if (input.flaggedCount > 0) return false;
  // A project with no priced records isn't complete, it's empty.
  if (input.totalRecords === 0) return false;
  return true;
}
