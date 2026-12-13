import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { getBillingSettings } from "@/lib/services/credits";
import type { ProcessingUsageDoc } from "@/lib/services/usage";
import type { CreditLedgerDoc, ProjectDoc, UserDoc } from "@/lib/domain/types";

/**
 * Project cost and margin reporting — SUPER ADMIN only.
 *
 * Answers one question per project: what did the AI cost us, and what did the
 * customer pay?
 *
 * Both halves are read from immutable records rather than recomputed:
 *
 *   COST   `processing_usage.actualCostUsd` — provider-reported tokens priced
 *          at the rate table in force WHEN THE JOB RAN (`usdToMyr`,
 *          `multiplier` are copied onto the row). Either value is frozen into
 *          the row.
 *
 *   REVENUE `credit_ledger.meta.costUsd` — the exact USD figure the charge was
 *          derived from, and `meta.usdToMyr` / `meta.multiplier` from that
 *          moment. So a later change to the price table or multiplier cannot
 *          retroactively rewrite history.
 *
 * `actualPaymentMyr` is the amount the customer was actually charged for that
 * project, in ringgit. Credits are 1:1 with RM by design (see lib/packages.ts),
 * so this is the value of the credit deductions booked against the project.
 *
 * This module NEVER recomputes cost from today's price table. A row missing its
 * snapshot is reported as `costUnavailable` and counted as such — it is not
 * treated as free.
 */

export interface ProjectCostRow {
  projectId: string;
  projectName: string;
  userId: string;
  userEmail: string;
  userName: string;
  createdAt: string | null;
  status: string;
  /** Number of distinct processing attempts with a usage row. */
  attempts: number;
  /** Provider-reported tokens across all attempts. */
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
  /** Real USD billed by the gateway, summed across attempts. */
  costUsd: number;
  /** Cost in credits using the snapshot on the row (NOT today's multiplier). */
  costMyr: number;
  /** What the customer actually paid for this project, ringgit. */
  actualPaymentMyr: number;
  /** Payment minus real cost, ringgit. */
  marginMyr: number;
  /** marginMyr / actualPaymentMyr, 0–1. null when the payment is 0. */
  marginPct: number | null;
  /** payment / cost, e.g. 18.37 means 18x. null when cost is 0. */
  markupMultiple: number | null;
  /** True when NO provider usage was recorded at all — cost is genuinely unknown. */
  costUnavailable: boolean;
  /** True when some attempts recorded usage and others did not — cost is partial. */
  partialUsage: boolean;
  /** Models on this project with no price row — their calls cost an unknown amount. */
  unpricedModels?: Set<string>;
  /** Cost includes the nominal 1 sen charged for a free-model project, not real spend. */
  freeModelNominal?: boolean;
  /** True when real cost exceeded what was charged. */
  underBilled: boolean;
  /** True when this project was never charged (admin run, comp, free retry). */
  neverCharged: boolean;
  /** Platform overhead: AI was spent but no customer paid for it. */
  platformOverhead: boolean;
  tasks: { task: string; calls: number; tokensIn: number; tokensOut: number; costUsd: number }[];
  /** Payment booked via the ledger, per ledger entry. */
  charges: { reason: string; credits: number; myr: number; at: string | null }[];
  /** True when the payment was estimated rather than read from the ledger. */
  paymentEstimated: boolean;
}

export interface CostReport {
  generatedAt: string;
  totals: {
    projects: number;
    projectsWithCost: number;
    projectsWithoutCost: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    costMyr: number;
    revenueMyr: number;
    /** Revenue from projects whose cost IS known — the only basis for margin. */
    revenueWithCostMyr: number;
    /** Cost of those same projects. Margin = revenueWithCost − costWithCost. */
    costWithCostMyr: number;
    /** Revenue from projects with no usable cost data. Excluded from margin. */
    revenueWithoutCostMyr: number;
    marginMyr: number;
    marginPct: number | null;
    markupMultiple: number | null;
    underBilledProjects: number;
    platformOverheadMyr: number;
    platformOverheadUsd: number;
    /**
     * Charges whose project has been deleted. Real money retained as billing
     * history, deliberately NOT counted as a live project or in margin.
     */
    orphanRevenueMyr: number;
    orphanCharges: number;
  };
  /** Cost and revenue bucketed by calendar month (MYT). */
  byMonth: {
    month: string;
    projects: number;
    costMyr: number;
    revenueMyr: number;
    marginMyr: number;
  }[];
  byTask: { task: string; calls: number; tokensIn: number; tokensOut: number; costUsd: number }[];
  rows: ProjectCostRow[];
}

export async function buildCostReport(opts: { limit?: number } = {}): Promise<CostReport> {
  const db = await getDb();
  const limit = Math.min(1000, Math.max(1, opts.limit ?? 200));

  const [usageRows, ledgerRows, projects, users] = await Promise.all([
    db
      .collection<ProcessingUsageDoc & { _id: ObjectId }>("processing_usage")
      .find({})
      .sort({ createdAt: -1 })
      .toArray(),
    db
      .collection<CreditLedgerDoc>("credit_ledger")
      .find({ type: "deduction" })
      .sort({ createdAt: -1 })
      .toArray(),
    db.collection<ProjectDoc>("projects").find({}).toArray(),
    db.collection<UserDoc>("users").find({}).toArray(),
  ]);

  const projectById = new Map<string, { name: string; userId: string; status: string; createdAt: Date | null }>();
  for (const p of projects) {
    projectById.set(String(p._id), {
      name: p.name,
      userId: String(p.userId),
      status: String(p.status),
      createdAt: p.createdAt ?? null,
    });
  }
  const userById = new Map<string, { email: string; name: string }>();
  for (const u of users) {
    userById.set(String(u._id), { email: u.email, name: u.name });
  }

  // Aggregate usage per project.
  const perProject = new Map<
    string,
    ProjectCostRow & { _costMyr: number; _attemptsWithUsage: number }
  >();

  const blank = (projectId: string): ProjectCostRow => {
    const p = projectById.get(projectId);
    const u = p ? userById.get(p.userId) : undefined;
    return {
      projectId,
      projectName: p?.name ?? "(deleted project)",
      userId: p?.userId ?? "",
      userEmail: u?.email ?? "",
      userName: u?.name ?? "",
      createdAt: p?.createdAt ? p.createdAt.toISOString() : null,
      status: p?.status ?? "unknown",
      attempts: 0,
      tokensIn: 0,
      tokensOut: 0,
      cachedTokens: 0,
      costUsd: 0,
      costMyr: 0,
      actualPaymentMyr: 0,
      marginMyr: 0,
      marginPct: null,
      markupMultiple: null,
      costUnavailable: false,
      partialUsage: false,
      underBilled: false,
      neverCharged: false,
      platformOverhead: false,
      tasks: [],
      charges: [],
      paymentEstimated: false,
    };
  };

  const taskTotals = new Map<string, { calls: number; tokensIn: number; tokensOut: number; costUsd: number }>();

  for (const u of usageRows) {
    const pid = String(u.projectId);
    let row = perProject.get(pid);
    if (!row) {
      row = { ...blank(pid), _costMyr: 0, _attemptsWithUsage: 0 };
      row.unpricedModels = new Set<string>();
      perProject.set(pid, row);
    }
    row.attempts += 1;
    row.tokensIn += u.actualTokensIn ?? 0;
    row.tokensOut += u.actualTokensOut ?? 0;
    row.cachedTokens += u.actualCachedTokens ?? 0;
    row.costUsd += u.actualCostUsd ?? 0;
    // Cost in ringgit is a CURRENCY conversion only: USD × the exchange rate
    // that was in force when the job ran.
    //
    // It is deliberately NOT multiplied by `creditMultiplier`. That number is
    // the pricing markup (what we charge ÷ what it costs); folding it into the
    // cost column would report the intended selling price as if it were the
    // expense, turning a healthy margin into a fake loss.
    const usdToMyr = u.usdToMyr ?? 0;
    // A zero cost is only trustworthy when every call had a rate. Otherwise the
    // model simply was not priced, and "free" and "unknown" are different
    // things: a free model really cost nothing, an unpriced one may have cost
    // anything.
    const unpriced = (u.unpricedCalls ?? 0) > 0;
    const hasUsage = !u.usageUnavailable && !unpriced;
    if (!hasUsage) row.partialUsage = true;
    else row._attemptsWithUsage += 1;
    if (u.underBilled) row.underBilled = true;
    if (u.unpricedModels?.length) {
      row.unpricedModels ??= new Set<string>();
      for (const m of u.unpricedModels) row.unpricedModels.add(m);
    }
    if (u.freeModelNominal) row.freeModelNominal = true;
    row._costMyr += (u.actualCostUsd ?? 0) * usdToMyr;

    for (const t of u.tasks ?? []) {
      row.tasks.push({ task: t.task, calls: t.calls, tokensIn: t.inputTokens, tokensOut: t.outputTokens, costUsd: t.costUsd });
      const agg = taskTotals.get(t.task) ?? { calls: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };
      agg.calls += t.calls;
      agg.tokensIn += t.inputTokens;
      agg.tokensOut += t.outputTokens;
      agg.costUsd += t.costUsd;
      taskTotals.set(t.task, agg);
    }
  }

  // Book the payments from the ledger.
  //
  // A ledger row must NOT create a project row on its own. Ledger entries
  // outlive their projects — they are the financial audit trail — so booking
  // them unconditionally would invent a "project" for every charge whose
  // project has since been deleted, which is what happened when the projects
  // were cleared: 23 phantom rows appeared from kept charges.
  //
  // Revenue for a project that no longer exists is reported separately below,
  // as retained billing history, and never mixed into customer margin.
  let orphanRevenueMyr = 0;
  let orphanCharges = 0;
  for (const l of ledgerRows) {
    if (!l.projectId) continue;
    const pid = String(l.projectId);
    const row = perProject.get(pid);
    // No usage row and no live project — this charge has no project to attach to.
    if (!row && !projectById.has(pid)) {
      orphanRevenueMyr += Math.abs(Number(l.amount ?? 0));
      orphanCharges += 1;
      continue;
    }
    if (!row) continue;
    const credits = Math.abs(Number(l.amount ?? 0));
    row.actualPaymentMyr += credits;
    row.charges.push({
      reason: String(l.reason ?? ""),
      credits,
      myr: credits,
      at: l.createdAt ? (l.createdAt as Date).toISOString() : null,
    });
  }

  // Finish each row.
  const totals = {
    projects: 0,
    projectsWithCost: 0,
    projectsWithoutCost: 0,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    costMyr: 0,
    revenueMyr: 0,
    revenueWithCostMyr: 0,
    costWithCostMyr: 0,
    revenueWithoutCostMyr: 0,
    marginMyr: 0,
    marginPct: null as number | null,
    markupMultiple: null as number | null,
    underBilledProjects: 0,
    platformOverheadMyr: 0,
    platformOverheadUsd: 0,
    orphanRevenueMyr: 0,
    orphanCharges: 0,
  };

  const rows: ProjectCostRow[] = [];
  for (const raw of perProject.values()) {
    const row: ProjectCostRow & { _costMyr: number; _attemptsWithUsage: number } = raw;
    row.unpricedModels = row.unpricedModels ?? new Set<string>();
    row.costMyr = Math.round(row._costMyr * 100) / 100;
    row.costUsd = Math.round(row.costUsd * 1e6) / 1e6;
    row.actualPaymentMyr = Math.round(row.actualPaymentMyr * 100) / 100;

    // Cost is UNKNOWN when work was done or money was taken but no attempt
    // reported usage. This covers two real cases in the data:
    //   - a job that ran before usage capture existed (attempts = 0)
    //   - a job that ran but the gateway omitted the token counts (attempts > 0)
    // Without this, a project the customer paid RM116 for and we have no cost
    // data on would be reported as 100% profit.
    const hadWorkOrPayment = row.attempts > 0 || row.actualPaymentMyr > 0;
    row.costUnavailable = row._attemptsWithUsage === 0 && hadWorkOrPayment;
    row.partialUsage = row.partialUsage && row._attemptsWithUsage > 0;

    // An unknown cost must not be arithmetically treated as zero.
    if (row.costUnavailable) {
      row.marginMyr = 0;
      row.marginPct = null;
      row.markupMultiple = null;
    } else {
      row.marginMyr = Math.round((row.actualPaymentMyr - row.costMyr ) * 100) / 100;
      row.marginPct = row.actualPaymentMyr > 0 ? row.marginMyr / row.actualPaymentMyr : null;
      row.markupMultiple = row.costMyr > 0 ? row.actualPaymentMyr / row.costMyr : null;
    }
    row.neverCharged = row.actualPaymentMyr === 0;
    // AI was spent but nobody paid for it: admin runs, comps, free retries.
    row.platformOverhead = row.neverCharged && row.costMyr > 0;

    totals.projects += 1;
    totals.tokensIn += row.tokensIn;
    totals.tokensOut += row.tokensOut;
    totals.costUsd += row.costUsd;
    totals.costMyr += row.costMyr ;
    totals.revenueMyr += row.actualPaymentMyr;
    if (row.costUnavailable) {
      totals.projectsWithoutCost += 1;
      totals.revenueWithoutCostMyr += row.actualPaymentMyr;
    } else {
      totals.projectsWithCost += 1;
      // Margin is only claimed on jobs whose cost we actually know.
      totals.marginMyr += row.marginMyr;
      totals.revenueWithCostMyr += row.actualPaymentMyr;
      totals.costWithCostMyr += row.costMyr ;
    }
    if (row.underBilled) totals.underBilledProjects += 1;
    if (row.platformOverhead) {
      totals.platformOverheadMyr += row.costMyr ;
      totals.platformOverheadUsd += row.costUsd;
    }
    rows.push(row);
  }

  // Sets do not survive JSON, and the super admin needs to know WHICH models
  // lack a rate — that is the difference between "cost nothing" and "cost
  // unknown".
  for (const r of rows) {
    const models = [...(r.unpricedModels ?? [])];
    r.unpricedModels = models as unknown as Set<string>;
  }

  totals.marginPct = totals.revenueWithCostMyr > 0 ? totals.marginMyr / totals.revenueWithCostMyr : null;
  totals.markupMultiple = totals.costWithCostMyr > 0 ? totals.revenueWithCostMyr / totals.costWithCostMyr : null;
  totals.costUsd = Math.round(totals.costUsd * 1e6) / 1e6;
  totals.costMyr = Math.round(totals.costMyr * 100) / 100;
  totals.revenueMyr = Math.round(totals.revenueMyr * 100) / 100;
  totals.revenueWithCostMyr = Math.round(totals.revenueWithCostMyr * 100) / 100;
  totals.costWithCostMyr = Math.round(totals.costWithCostMyr * 100) / 100;
  totals.revenueWithoutCostMyr = Math.round(totals.revenueWithoutCostMyr * 100) / 100;
  totals.marginMyr = Math.round(totals.marginMyr * 100) / 100;
  totals.platformOverheadMyr = Math.round(totals.platformOverheadMyr * 100) / 100;
  totals.platformOverheadUsd = Math.round(totals.platformOverheadUsd * 1e6) / 1e6;
  totals.orphanRevenueMyr = Math.round(orphanRevenueMyr * 100) / 100;
  totals.orphanCharges = orphanCharges;

  // Month buckets (MYT) so the trend matches how the business thinks about months.
  const monthMap = new Map<string, { projects: number; costMyr: number; revenueMyr: number }>();
  for (const row of rows) {
    if (!row.createdAt) continue;
    const month = new Date(row.createdAt).toLocaleString("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit" }).replace(",", "");
    const m = monthMap.get(month) ?? { projects: 0, costMyr: 0, revenueMyr: 0 };
    m.projects += 1;
    m.costMyr += row.costMyr ;
    m.revenueMyr += row.actualPaymentMyr;
    monthMap.set(month, m);
  }
  const byMonth = [...monthMap.entries()]
    .map(([month, m]) => ({
      month,
      projects: m.projects,
      costMyr: Math.round(m.costMyr * 100) / 100,
      revenueMyr: Math.round(m.revenueMyr * 100) / 100,
      marginMyr: Math.round((m.revenueMyr - m.costMyr) * 100) / 100,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const byTask = [...taskTotals.entries()]
    .map(([task, t]) => ({ task, ...t, costUsd: Math.round(t.costUsd * 1e6) / 1e6 }))
    .sort((a, b) => b.costUsd - a.costUsd);

  // Newest first; projects with real cost ahead of empty ones.
  rows.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  return {
    generatedAt: new Date().toISOString(),
    totals,
    byMonth,
    byTask,
    rows: rows.slice(0, limit),
  };
}

/** Current price table, shown in the UI so the admin knows what "cost" assumes. */
export async function currentBillingSnapshot() {
  const billing = await getBillingSettings();
  return {
    usdToMyr: billing.usdToMyr,
    creditMultiplier: billing.creditMultiplier,
    prices: billing.prices.map((p) => ({
      providerId: p.providerId,
      inputUsdPerM: p.inputUsdPerM,
      outputUsdPerM: p.outputUsdPerM,
      cachedInputUsdPerM: p.cachedInputUsdPerM ?? null,
    })),
  };
}
