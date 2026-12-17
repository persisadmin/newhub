import { ObjectId } from "mongodb";

export type Role = "contractor" | "admin" | "supplier" | "reviewer";

export interface UserDoc {
  _id: ObjectId;
  email: string;
  name: string;
  image?: string;
  passwordHash?: string; // absent on legacy accounts created through Google before email-only sign-in
  role: Role;
  /** Present on legacy accounts that were created through Google before email-only sign-in. */
  emailVerified?: Date | null;
  /** Optional profile details the user can fill in from Settings. */
  companyName?: string;
  phone?: string;
  address?: {
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    postcode?: string;
  };
  /** Set when the user dismisses the getting-started checklist (hides it permanently). */
  onboardingChecklistDismissedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ProjectStatus =
  | "draft"
  | "processing"
  | "awaiting_review"
  | "completed"
  | "archived";

export interface ProjectDoc {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  description?: string;
  status: ProjectStatus;
  tenderTitle?: string;
  tenderNumber?: string;
  tenderAgency?: string;
  tenderCategory?: string;
  closingDate?: Date;
  tenderValue?: number;
  regionState?: string;
  regionDistrict?: string;
  regionKumpulan?: "A" | "B" | "C" | "D";
  /** Profit markup (%) applied on top of selected cost prices at read time.
   *  Tender price = selectedPrice × (1 + pct/100). Undefined/null = no uplift. */
  profitMarginPct?: number | null;
  /** Contingency sum (%) applied on top of cost, before the profit margin.
   *  Tender price = selectedPrice × (1 + contingency/100) × (1 + margin/100). */
  contingencyPct?: number | null;
  /** Parameters for the post-processing Price Breakdown & Tender Sum panel. */
  tenderParams?: {
    /** Project duration in working days (drives direct site labour cost). */
    durationDays?: number | null;
    /** Number of general workers on site. */
    workerCount?: number | null;
    /** Daily wage per worker (RM), e.g. from CIDB construction wage rates. */
    laborRatePerDay?: number | null;
  };
  currentStage?: PipelineStage;
  stageUpdatedAt?: Date;
  processingError?: string;
  strategyNarrative?: string;
  strategyNarrativeAt?: Date;
  strategyAudioParts?: number;
  /** One free retry per project: set after a failed first paid attempt is retried. */
  freeRetryUsed?: boolean;
  /**
   * The document has been charged for but its run has not finished yet (Gate 1
   * stopped a lump-sum tender awaiting the derive choice). While set, resuming
   * the same document must not charge again. Cleared when the run completes,
   * fails or is cancelled.
   */
  paidProcessing?: boolean;
  /** The document that `paidProcessing` refers to. */
  paidDocumentId?: string;
  paidAt?: Date;
  /** Gate 1 classification of the uploaded tender document. */
  docType?: "measured_boq" | "lumpsum" | "schedule_of_rates" | "unreadable";
  /** True when a lump-sum tender is waiting on the user to choose the derived-BOQ path. */
  lumpsumPendingChoice?: boolean;
  /** Gate 2: set when an extraction was judged degenerate and credits were auto-refunded. */
  degenerateRefundAt?: Date;
  degenerateReason?: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt?: Date;
}

export type PipelineStage =
  | "uploading"
  | "document_processing"
  | "text_extraction"
  | "drawing_extraction"
  | "tender_info_extraction"
  | "material_extraction"
  | "work_extraction"
  | "boq_generation"
  | "price_matching"
  | "pricing_analysis"
  | "strategy_narrative"
  | "document_generation"
  | "completed";

export interface TenderDocumentDoc {
  _id: ObjectId;
  projectId: ObjectId;
  userId: ObjectId;
  filename: string;
  contentType: string;
  sizeBytes: number;
  storagePath: string;
  uploadedAt: Date;
}

export interface TenderExtractionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  attempt: number;
  title?: string;
  tenderNumber?: string;
  agency?: string;
  category?: string;
  closingDate?: Date;
  rawTextLength: number;
  extractedAt: Date;
}

export interface BoqItemDoc {
  _id: ObjectId;
  projectId: ObjectId;
  itemNo: string;
  description: string;
  normalisedDescription: string;
  category: "material" | "process" | "labour" | "other";
  quantity: number | null;
  unit: string | null;
  normalisedUnit: string | null;
  /**
   * Trade/section heading the line belongs to.
   *
   * Previously carried on the normalised line but absent from the stored
   * document, so the grouping the extractor worked out was lost on write.
   */
  section?: string;
  /**
   * On a derived (lump-sum) BOQ: the assumption behind the quantity and the
   * crew/plant it implies. The model is explicitly asked for this; without it
   * stored, a user is shown an estimated quantity with no way to judge it.
   */
  notes?: string;
  /** True when this item was derived (provisional BOQ from a lump-sum tender),
   *  so its quantity is an estimate — never a measured quantity from the document. */
  estimated?: boolean;
  /** Where the line came from. Absent on legacy items = prose/BOQ extraction. */
  source?: "text" | "drawing";
  /** Provenance for a line taken off a drawing sheet. */
  drawingRef?: {
    page: number;
    drawingNo?: string | null;
    sheetTitle?: string | null;
    tileId?: string | null;
    /** "printed" = stated on a schedule/callout; "derived" = arithmetic over printed figures. */
    basis: "printed" | "derived";
    derivation?: string | null;
    mark?: string | null;
  };
  createdAt: Date;
}

export type ReviewFlag =
  | "missing_price"
  | "off_benchmark"
  | "low_match_confidence"
  | "unit_mismatch"
  | "llm_estimate"
  /** Quantity came off a drawing (derived arithmetic or a schedule row) and has
   *  not been signed off by a human yet. */
  | "drawing_derived"
  | null;

export interface PricingRecordDoc {
  _id: ObjectId;
  itemId: ObjectId;
  projectId: ObjectId;
  description: string;
  normalisedDescription: string;
  category: string;
  quantity: number | null;
  unit: string | null;
  normalisedUnit: string | null;
  contractorPrice: number | null;
  contractorPriceSource: string | null;
  benchmarkPrice: number | null;
  benchmarkPriceSource: string | null;
  hybridPrice: number | null;
  selectedPrice: number | null;
  selectedPriceSource: "contractor" | "benchmark" | "hybrid" | "manual" | "llm_estimate" | null;
  matchConfidence: number | null;
  regionAdjustmentPct: number | null;
  reviewFlag: ReviewFlag;
  /** Absent on legacy records = prose BOQ extraction. */
  source?: "text" | "drawing";
  /** Provenance when the quantity came off a drawing sheet. */
  drawingRef?: {
    page: number;
    drawingNo?: string | null;
    sheetTitle?: string | null;
    tileId?: string | null;
    basis: "printed" | "derived";
    derivation?: string | null;
    mark?: string | null;
  };
  /** LLM pricing assist output (present only when Kimi assisted). */
  llmSuggestedPrice?: number | null;
  llmConfidence?: number | null;
  llmReasoning?: string | null;
  llmMatched?: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BenchmarkPriceDoc {
  _id: ObjectId;
  description: string;
  normalisedDescription: string;
  category: string;
  unit: string;
  normalisedUnit: string;
  price: number;
  currency: "MYR";
  source: string; // e.g. "JKR", "CIDB", "sample-seed"
  sourceRef?: string;
  effectiveDate?: Date;
  isSeedSample: boolean;
  createdAt: Date;
}

export interface ContractorPriceDoc {
  _id: ObjectId;
  userId: ObjectId;
  normalisedDescription: string;
  category: string;
  normalisedUnit: string;
  price: number;
  currency: "MYR";
  source: string;
  createdAt: Date;
  updatedAt: Date;
}

export type PriceSubmissionKind = "benchmark" | "quotation";
export type PriceSubmissionStatus = "pending_review" | "committed" | "discarded";

export interface PriceRow {
  description: string;
  unit: string;
  price: number;
}

/**
 * A submitted price document: admins upload government agency price lists
 * (→ benchmark_prices on commit), users upload supplier quotations
 * (→ their contractor_prices library on commit). Rows are LLM-extracted,
 * reviewed in the UI, then committed.
 */
export interface PriceSubmissionDoc {
  _id: ObjectId;
  kind: PriceSubmissionKind;
  userId: ObjectId;
  userEmail: string;
  /** Agency name (benchmark) or supplier name (quotation). */
  sourceName: string;
  effectiveDate?: Date;
  filename: string;
  rows: PriceRow[];
  status: PriceSubmissionStatus;
  committedRows?: number;
  createdAt: Date;
  committedAt?: Date;
}

export interface SubscriptionDoc {
  _id: ObjectId;
  userId: ObjectId;
  plan: string;
  interval: "monthly" | "yearly";
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentStatus = "initiated" | "qr_presented" | "paid_pending_verify" | "verified" | "failed" | "expired";

export interface PaymentDoc {
  _id: ObjectId;
  userId: ObjectId;
  plan: string;
  interval: string;
  amount: number; // in sen (MYR cents)
  currency: "MYR";
  status: PaymentStatus;
  provider: string;
  providerRef: string;
  qrPayload?: string;
  /** Checkout method the customer chose (chip_* is the live processor). */
  method?: "chip_fpx" | "chip_duitnow_qr" | "payhalal" | "duitnow_qr" | "tngd";
  /** Gateway transaction/purchase id (Chip purchase id, PayHalal transaction id). */
  providerTransactionId?: string;
  /** PayHalal payment channel, e.g. "FPX" or "CC". */
  channel?: string;
  /** Package price (sen) — same as amount; customers pay the exact listed price. */
  baseAmount?: number;
  /**
   * DuitNow static-QR rail only: the 1–99 sen discount slot this checkout
   * holds. That rail is matched by AMOUNT ONLY (the notification carries no
   * transaction id), so distinct discounts give concurrent orders for the same
   * base price distinct payable amounts and make the match unambiguous. The
   * customer is never charged MORE than the listed price.
   *
   * The TNGD cashier rail sets 0: its cashier page carries the transaction id
   * (bizNo / acquirementId), so the payment is matched exactly and the amount
   * never needs to be made unique.
   */
  discountSen?: number;
  /** What the customer must transfer: baseAmount - discountSen, in sen. */
  payableSen?: number;
  /** When this checkout stops holding its discount slot and is swept to expired. */
  expiresAt?: Date;
  /** Legacy: random cents suffix used before tag-62 reference matching. */
  uniqueSen?: number;
  /** Coupon code redeemed for this payment (e.g. test coupon → RM0.10). */
  couponCode?: string;
  createdAt: Date;
  updatedAt: Date;
  verifiedAt?: Date;
}

/** Admin-managed coupon: overrides the package price (e.g. RM0.10 test purchases). */
export type CouponAudience =
  | "all"
  | "essential"
  | "full"
  | "user"
  /** Retired tiers: kept so coupons created under the old lineup still resolve. */
  | "starter"
  | "professional"
  | "enterprise";

export interface CouponDoc {
  _id: ObjectId;
  /** Uppercase coupon name, e.g. "MERDEKA30". Names may be reused, but never
   *  by two coupons whose active windows overlap. */
  code: string;
  /** Percentage discount off the package price (1–99). */
  discountPct: number;
  /** Active window. */
  startsAt: Date;
  endsAt: Date;
  /** Who may redeem: everyone, one package tier, or a specific user. */
  audience: CouponAudience;
  /** Lowercased email — required when audience = "user". */
  userEmail?: string;
  /** Max redemptions; null = unlimited. */
  maxUses: number | null;
  usedCount: number;
  active: boolean;
  note?: string;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  /** Legacy field from the fixed-price coupon design (pre-percentage). */
  priceSen?: number;
}

/** Raw record of a payment notification forwarded from the merchant's phone. */
export interface PaymentNotificationDoc {
  _id: ObjectId;
  text: string;
  packageName?: string;
  postedAt?: Date;
  amountsSen: number[];
  matchedPaymentId?: ObjectId;
  matched: boolean;
  createdAt: Date;
}

export type CreditEntryType = "grant" | "deduction" | "refund" | "adjustment";

/** Immutable credit ledger entry. Balance is derived by summing `amount`. */
export interface CreditLedgerDoc {
  _id: ObjectId;
  userId: ObjectId;
  type: CreditEntryType;
  /** Signed credits: positive = top-up/refund, negative = deduction. 1 credit = RM 1. */
  amount: number;
  reason: string;
  projectId?: ObjectId;
  paymentId?: ObjectId;
  attempt?: number;
  meta?: {
    estimatedTokensIn?: number;
    estimatedTokensOut?: number;
    costUsd?: number;
    usdToMyr?: number;
    multiplier?: number;
    provider?: string;
    model?: string;
    documentId?: string;
    /** Size-derived credits before the floor and rounding were applied. */
    sizeBasedCredits?: number;
    /** The 10-credit project floor. */
    minimumCredits?: number;
    /** True when the charge was raised to the floor. */
    minApplied?: boolean;
    /** Credits are rounded up to a whole multiple of this many credits. */
    roundingStep?: number;
    /** Portion of this project's charge covered by the complimentary credit, in sen. */
    compAppliedSen?: number;
  };
  createdAt: Date;
}

/**
 * The one complimentary tender credit bundled with every registration.
 * Lives outside the credit ledger so a new account's balance reads 0.
 */
export interface CompCreditDoc {
  _id: ObjectId;
  userId: ObjectId;
  /** Ringgit value at grant time, in sen (RM 10). */
  valueSen: number;
  reason: string;
  createdAt: Date;
  /** Set the moment the credit is spent on a project; null while available. */
  usedAt: Date | null;
  projectId?: ObjectId | null;
  attempt?: number | null;
  /** How much of the value this project consumed, in sen. */
  appliedSen?: number | null;
}

export interface AuditLogDoc {
  _id: ObjectId;
  userId: ObjectId | null;
  action: string;
  entityType: string;
  entityId: string;
  previousValue?: unknown;
  newValue?: unknown;
  source: string;
  timestamp: Date;
}

export interface PasswordResetDoc {
  _id: ObjectId;
  userId: ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt?: Date;
}

export interface ProcessingJobDoc {
  _id: ObjectId;
  projectId: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  attempt: number;
  stage: PipelineStage;
  status: "running" | "completed" | "failed" | "cancelled" | "awaiting_choice" | "refunded";
  error?: string;
  startedAt: Date;
  finishedAt?: Date;
}

/* ---------------- Admin issues board ---------------- */

export type IssueStatus = "open" | "in_progress" | "done";

/** An internal issue raised by an admin for discussion among the admin team. */
export interface IssueDoc {
  _id: ObjectId;
  title: string;
  description: string;
  status: IssueStatus;
  createdBy: ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
  /** Denormalised for list display. */
  commentCount: number;
}

/** A feedback comment on an issue, written by an admin. */
export interface IssueCommentDoc {
  _id: ObjectId;
  issueId: ObjectId;
  body: string;
  createdBy: ObjectId;
  createdByName?: string;
  createdAt: Date;
}

/* ---------------- Helpline (user ↔ support chat) ---------------- */

/** One ongoing chat thread between a user and the support team. */
export interface SupportThreadDoc {
  _id: ObjectId;
  userId: ObjectId;
  userName?: string;
  userEmail?: string;
  createdAt: Date;
  /** Drives the 14-day retention TTL — bumped on every message. */
  lastMessageAt: Date;
  /** Last time each side read the thread (for unread badges + "seen"). */
  userLastReadAt?: Date;
  supportLastReadAt?: Date;
  /** Typing indicators (30s freshness window, checked client-side). */
  userTypingAt?: Date;
  supportTypingAt?: Date;
  /** When support was last emailed about unread user messages. */
  supportNotifiedAt?: Date;
}

export type SupportMessageKind = "text" | "image";

export interface SupportMessageDoc {
  _id: ObjectId;
  threadId: ObjectId;
  senderRole: "user" | "support";
  senderId: ObjectId;
  senderName?: string;
  kind: SupportMessageKind;
  /** Text body (text kind; optional caption for images). */
  body?: string;
  /** Storage pointer for image kind (R2 or local fallback). */
  imagePath?: string;
  imageContentType?: string;
  createdAt: Date;
}


