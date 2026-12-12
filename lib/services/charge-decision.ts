/**
 * The charge decision for starting (or resuming) a tender run.
 *
 * Extracted as a pure function so the money rules can be asserted in
 * scripts/check-charge-rules.ts instead of reasoned about across the route.
 *
 * Precedence — first match wins:
 *   1. admin            — never charged (testing/support)
 *   2. already_paid     — this document was charged and its run has not finished
 *                         (Gate 1 stopped a lump-sum tender awaiting the derive
 *                         choice). Resuming must not bill the same document twice.
 *   3. free_retry       — the previous attempt genuinely failed and the one free
 *                         retry per project is unused.
 *   4. comp_credit      — the complimentary tender credit covers the whole charge.
 *   5. wallet           — deduct the shortfall; refused when the balance is short.
 */
export type ChargeReason = "admin" | "already_paid" | "free_retry" | "comp_credit" | "wallet" | "insufficient";

export interface ChargeInput {
  isAdmin: boolean;
  /** Document id the project is already paid for, or null when nothing is owed-exempt. */
  alreadyPaidDocumentId: string | null;
  /** Document being started now. */
  documentId: string;
  lastJobStatus: string | null;
  freeRetryUsed: boolean;
  /** Credits to take from the wallet under the normal path. */
  walletCredits: number;
  balance: number;
  /** The comp credit covers this project in full (walletCredits === 0). */
  compApplies: boolean;
}

export interface ChargeDecision {
  /** Whether the run may start at all. */
  allowed: boolean;
  reason: ChargeReason;
  /** Credits to deduct from the ledger (0 for every non-wallet reason). */
  walletCredits: number;
  /** True when the comp credit should be consumed on this run. */
  consumeCompCredit: boolean;
  /** True when this run should record that the document is paid-for. */
  markPaid: boolean;
}

const EPS = 1e-9;

export function decideCharge(input: ChargeInput): ChargeDecision {
  const none = { walletCredits: 0, consumeCompCredit: false, markPaid: false };

  if (input.isAdmin) return { allowed: true, reason: "admin", ...none };

  // Same document, already paid, run not finished → free resume. Compared by id
  // so a paid flag left on one document cannot discount another.
  if (input.alreadyPaidDocumentId && input.alreadyPaidDocumentId === input.documentId) {
    return { allowed: true, reason: "already_paid", ...none };
  }

  if (input.lastJobStatus === "failed" && !input.freeRetryUsed) {
    return { allowed: true, reason: "free_retry", ...none };
  }

  if (input.compApplies && input.walletCredits <= 0) {
    return { allowed: true, reason: "comp_credit", ...none, consumeCompCredit: true, markPaid: true };
  }

  if (input.balance + EPS < input.walletCredits) {
    return { allowed: false, reason: "insufficient", ...none };
  }

  return {
    allowed: true,
    reason: "wallet",
    walletCredits: input.walletCredits,
    consumeCompCredit: false,
    markPaid: true,
  };
}
