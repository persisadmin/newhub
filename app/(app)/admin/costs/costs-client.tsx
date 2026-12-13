"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui";

/**
 * SUPER ADMIN: project cost and margin.
 *
 * One row per project: what the AI actually cost (provider-reported tokens,
 * priced at the rate table in force WHEN THE JOB RAN) and what the customer
 * actually paid in ringgit. Both figures are read from immutable records —
 * nothing here is recalculated from today's prices.
 *
 * The page is deliberately honest about what it cannot see: a project whose
 * provider omitted the token usage is shown as "cost unknown" rather than as
 * pure profit.
 */

interface CostRow {
  projectId: string;
  projectName: string;
  userId: string;
  userEmail: string;
  userName: string;
  createdAt: string | null;
  status: string;
  attempts: number;
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
  costUsd: number;
  costMyr: number;
  actualPaymentMyr: number;
  marginMyr: number;
  marginPct: number | null;
  markupMultiple: number | null;
  costUnavailable: boolean;
  partialUsage: boolean;
  /** Models on this project with no rate row — their cost is unknown. */
  unpricedModels?: string[];
  /** The cost shown includes the nominal 1 sen for a free-model project. */
  freeModelNominal?: boolean;
  underBilled: boolean;
  neverCharged: boolean;
  platformOverhead: boolean;
  tasks: { task: string; calls: number; tokensIn: number; tokensOut: number; costUsd: number }[];
  charges: { reason: string; credits: number; myr: number; at: string | null }[];
}

interface Report {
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
    revenueWithCostMyr: number;
    costWithCostMyr: number;
    revenueWithoutCostMyr: number;
    marginMyr: number;
    marginPct: number | null;
    markupMultiple: number | null;
    underBilledProjects: number;
    platformOverheadMyr: number;
    platformOverheadUsd: number;
    orphanRevenueMyr: number;
    orphanCharges: number;
  };
  byMonth: { month: string; projects: number; costMyr: number; revenueMyr: number; marginMyr: number }[];
  byTask: { task: string; calls: number; tokensIn: number; tokensOut: number; costUsd: number }[];
  rows: CostRow[];
  billing: {
    usdToMyr: number;
    creditMultiplier: number;
    prices: { providerId: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM: number | null }[];
  };
}

const myr = (n: number) => `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usd = (n: number) => `$${n.toLocaleString("en-MY", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
const num = (n: number) => n.toLocaleString("en-MY");
const pct = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1)}%`);

export default function AdminCostsPage() {
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyOverhead, setOnlyOverhead] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetch("/api/admin/costs?limit=500");
    if (res.status === 403) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    const json = await res.json();
    if (json.ok) setData(json.data);
    else setError(json.error?.message ?? "Could not load the cost report.");
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.rows.filter((r) => {
      if (onlyOverhead && !r.platformOverhead) return false;
      if (!q) return true;
      return (
        r.projectName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        r.userName.toLowerCase().includes(q)
      );
    });
  }, [data, query, onlyOverhead]);

  if (forbidden) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Restricted</CardTitle>
          <CardDescription>
            Cost and margin reporting is limited to the super admin. Ask for your email to be added to
            the <code>SUPER_ADMIN</code> variable.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" /> Could not load
          </CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (!data) return null;
  const t = data.totals;
  // Every model across the report with no rate — the operator needs to name them.
  const unpricedModels = [...new Set(data.rows.flatMap((r) => r.unpricedModels ?? []))].sort();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Project cost &amp; margin</h1>
          <p className="text-sm text-muted-foreground">
            What each project cost in tokens and USD, and what the customer paid. Super admin only.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh
        </Button>
      </div>

      {/* Headline figures */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>AI cost (real)</CardDescription>
            <CardTitle className="text-2xl">{myr(t.costMyr)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">{usd(t.costUsd)} across {num(t.projectsWithCost)} projects</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Customers paid</CardDescription>
            <CardTitle className="text-2xl">{myr(t.revenueMyr)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">{num(t.projects)} projects created</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Margin (known cost only)</CardDescription>
            <CardTitle className={`text-2xl ${t.marginMyr < 0 ? "text-destructive" : ""}`}>{myr(t.marginMyr)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {pct(t.marginPct)} of {myr(t.revenueWithCostMyr)} ·{" "}
            {t.markupMultiple ? `${t.markupMultiple.toFixed(1)}x cost` : "—"}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Tokens</CardDescription>
            <CardTitle className="text-2xl">{num(t.tokensIn + t.tokensOut)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {num(t.tokensIn)} in / {num(t.tokensOut)} out
          </CardContent>
        </Card>
      </div>

      {/* Warnings — this is where the report admits what it cannot see */}
      {(t.projectsWithoutCost > 0 || t.underBilledProjects > 0) && (
        <Card className="border-amber-500/40">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-500" /> Read with care
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {t.projectsWithoutCost > 0 && (
              <p>
                <strong>{t.projectsWithoutCost}</strong> project(s) — worth{" "}
                <strong>{myr(t.revenueWithoutCostMyr)}</strong> of revenue — have no provider-reported
                usage. Their cost is <em>unknown</em>, not zero, so they are excluded from the margin above
                and cannot be judged profitable either way.
              </p>
            )}
            {t.underBilledProjects > 0 && (
              <p>
                <strong>{t.underBilledProjects}</strong> project(s) cost more than the customer was charged.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Platform overhead — AI we paid for that nobody bought */}
      {t.platformOverheadMyr > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Platform overhead (unbilled AI)</CardDescription>
            <CardTitle className="text-xl">{myr(t.platformOverheadMyr)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {usd(t.platformOverheadUsd)} spent on admin runs, complimentary and free-retry jobs. Real money
            with no matching revenue — kept out of the margin above so customer economics stay clean.
          </CardContent>
        </Card>
      )}

      {/* Charges that outlived their projects */}
      {t.orphanCharges > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Retained billing history</CardDescription>
            <CardTitle className="text-xl">{myr(t.orphanRevenueMyr)}</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-muted-foreground">
            {num(t.orphanCharges)} charge(s) for projects that have since been deleted. The money was
            genuinely taken, so it stays in the ledger — but it is not a live project and is excluded from
            the margin above.
          </CardContent>
        </Card>
      )}

      {/* Models with no rate — the actionable warning, before the table */}
      {unpricedModels.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-destructive" /> Models with no rate
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              {unpricedModels.length === 1 ? "This model has" : "These models have"} no price row, so
              calls made by {unpricedModels.length === 1 ? "it" : "them"} are recorded as{" "}
              <strong>unknown cost</strong> rather than guessed at another model&apos;s rate:
            </p>
            <ul className="list-inside list-disc font-mono text-xs">
              {unpricedModels.map((m) => <li key={m}>{m}</li>)}
            </ul>
            <p className="text-xs text-muted-foreground">
              A free model legitimately costs nothing — add it with a rate of 0 to say so explicitly. Until
              then its projects cannot be judged profitable and are excluded from the margin above.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Price table in force — so "cost" is never a mystery */}
      <Card>
        <CardHeader className="pb-2">
          <CardDescription>Rates used — US dollars per 1M tokens</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-xs text-muted-foreground">
          <p>
            These are <strong>prices per million tokens</strong>, not token counts. The failover card on the
            Admin screen shows token counts from a test call — a different quantity with similar column names.
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 pt-1">
            <span>USD→MYR {data.billing.usdToMyr}</span>
            <span>credit multiplier {data.billing.creditMultiplier}</span>
            {data.billing.prices.map((p) => (
              <span key={p.providerId}>
                {p.providerId}: in ${p.inputUsdPerM}/M · out ${p.outputUsdPerM}/M
                {p.cachedInputUsdPerM !== null ? ` · cached $${p.cachedInputUsdPerM}/M` : ""}
              </span>
            ))}
          </div>
          <p>
            These are the rates that produced the costs above. Where a rate was synced from the provider, the
            provider&rsquo;s own figure plus the configured markup is stored as one number — so the figure shown
            is what the cost calculation used, not a base rate with markup still to add.
          </p>
        </CardContent>
      </Card>

      {/* By task */}
      {data.byTask.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Where the money goes</CardTitle>
            <CardDescription>Real cost per pipeline task, all projects.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2">Task</th>
                    <th className="px-2 py-2 text-right">Calls</th>
                    <th className="px-2 py-2 text-right">Tokens in</th>
                    <th className="px-2 py-2 text-right">Tokens out</th>
                    <th className="px-2 py-2 text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byTask.map((b) => (
                    <tr key={b.task} className="border-t">
                      <td className="px-2 py-1.5 font-medium">{b.task}</td>
                      <td className="px-2 py-1.5 text-right">{num(b.calls)}</td>
                      <td className="px-2 py-1.5 text-right">{num(b.tokensIn)}</td>
                      <td className="px-2 py-1.5 text-right">{num(b.tokensOut)}</td>
                      <td className="px-2 py-1.5 text-right">{usd(b.costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Per project */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Projects</CardTitle>
          <CardDescription>
            {num(rows.length)} shown. Expand a row for the per-task breakdown and the exact charges.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by project or customer…"
                className="w-full rounded-md border bg-background py-2 pl-8 pr-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyOverhead} onChange={(e) => setOnlyOverhead(e.target.checked)} />
              Unbilled only
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-2 py-2">Project</th>
                  <th className="px-2 py-2">Customer</th>
                  <th className="px-2 py-2 text-right">Tokens</th>
                  <th className="px-2 py-2 text-right">Cost (USD)</th>
                  <th className="px-2 py-2 text-right">Cost (RM)</th>
                  <th className="px-2 py-2 text-right">Paid (RM)</th>
                  <th className="px-2 py-2 text-right">Margin</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const open = expanded === r.projectId;
                  return (
                    <>
                      <tr
                        key={r.projectId}
                        className="cursor-pointer border-t hover:bg-muted/50"
                        onClick={() => setExpanded(open ? null : r.projectId)}
                      >
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1.5">
                            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            <span className="font-medium">{r.projectName}</span>
                            {r.costUnavailable && <Badge variant="destructive">cost unknown</Badge>}
                            {!r.costUnavailable && (r.unpricedModels?.length ?? 0) > 0 && (
                              <Badge variant="destructive">unpriced model</Badge>
                            )}
                            {r.freeModelNominal && <Badge variant="secondary">free model · nominal 1 sen</Badge>}
                            {r.underBilled && <Badge variant="destructive">under-billed</Badge>}
                            {r.platformOverhead && <Badge variant="secondary">unbilled</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-MY") : "—"} · {r.status}
                            {r.attempts > 0 ? ` · ${r.attempts} run(s)` : ""}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <div className="text-xs">{r.userName || "—"}</div>
                          <div className="text-xs text-muted-foreground">{r.userEmail}</div>
                        </td>
                        <td className="px-2 py-2 text-right text-xs">
                          {num(r.tokensIn)} / {num(r.tokensOut)}
                        </td>
                        <td className="px-2 py-2 text-right">{r.costUnavailable ? "—" : usd(r.costUsd)}</td>
                        <td className="px-2 py-2 text-right">{r.costUnavailable ? "—" : myr(r.costMyr)}</td>
                        <td className="px-2 py-2 text-right font-medium">{myr(r.actualPaymentMyr)}</td>
                        <td className={`px-2 py-2 text-right ${!r.costUnavailable && r.marginMyr < 0 ? "text-destructive" : ""}`}>
                          {r.costUnavailable ? "—" : myr(r.marginMyr)}
                          <div className="text-xs text-muted-foreground">{pct(r.marginPct)}</div>
                        </td>
                        <td className="px-2 py-2 text-right text-xs text-muted-foreground">
                          {r.markupMultiple ? `${r.markupMultiple.toFixed(1)}x` : ""}
                        </td>
                      </tr>
                      {open && (
                        <tr key={`${r.projectId}-detail`} className="border-t bg-muted/30">
                          <td colSpan={8} className="px-4 py-3">
                            <div className="grid gap-4 md:grid-cols-2">
                              <div>
                                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                                  Cost by task
                                </p>
                                {r.tasks.length === 0 ? (
                                  <p className="text-xs text-muted-foreground">No per-task data recorded.</p>
                                ) : (
                                  <table className="w-full text-xs">
                                    <tbody>
                                      {r.tasks.map((tk, i) => (
                                        <tr key={`${tk.task}-${i}`} className="border-t border-border/50">
                                          <td className="py-1">{tk.task}</td>
                                          <td className="py-1 text-right text-muted-foreground">
                                            {num(tk.tokensIn)}/{num(tk.tokensOut)}
                                          </td>
                                          <td className="py-1 text-right">{usd(tk.costUsd)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </div>
                              <div>
                                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                                  Charges
                                </p>
                                {r.charges.length === 0 ? (
                                  <p className="text-xs text-muted-foreground">
                                    Never charged — admin run, complimentary credit or free retry.
                                  </p>
                                ) : (
                                  <table className="w-full text-xs">
                                    <tbody>
                                      {r.charges.map((c, i) => (
                                        <tr key={`${c.reason}-${i}`} className="border-t border-border/50">
                                          <td className="py-1">{c.reason}</td>
                                          <td className="py-1 text-right">{myr(c.myr)}</td>
                                          <td className="py-1 text-right text-muted-foreground">
                                            {c.at ? new Date(c.at).toLocaleDateString("en-MY") : ""}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                                <p className="mt-2 text-xs text-muted-foreground">
                                  Cached input tokens: {num(r.cachedTokens)}
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-2 py-8 text-center text-muted-foreground">
                      No projects match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Generated {new Date(data.generatedAt).toLocaleString("en-MY")}. Cost is what the gateway reported at
        the time each job ran; it is not recalculated when prices change.
      </p>
    </div>
  );
}
