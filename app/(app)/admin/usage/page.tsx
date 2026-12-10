"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui";

/**
 * Admin: usage reconciliation.
 *
 * PERSIS charges processing up front from file size (a guess). This page shows
 * what the AI providers actually billed, per attempt, so the real margin is
 * visible — and flags runs where actual spend exceeded what the customer paid.
 */

interface TaskUsage {
  task: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  calls: number;
  costUsd: number;
}
interface Run {
  projectId: string;
  attempt: number;
  creditsCharged: number;
  actualCreditsEquivalent: number;
  actualCostUsd: number;
  actualTokensIn: number;
  actualTokensOut: number;
  actualCachedTokens?: number;
  marginCredits: number | null;
  underBilled: boolean;
  usageUnavailable: boolean;
  tasks: TaskUsage[];
  createdAt: string;
}
interface PriceCoverage {
  providerId: string;
  name: string;
  model: string;
  exactMatch: boolean;
  priceUsed: { providerId?: string; inputUsdPerM: number; outputUsdPerM: number; cachedInputUsdPerM?: number };
}
interface Data {
  summary: {
    recordedAttempts: number;
    totalAttempts: number;
    coveragePct: number | null;
    creditsCharged: number;
    actualCreditsEquivalent: number;
    actualCostUsd: number;
    aiShareOfRevenuePct: number | null;
    marginCredits: number;
    tokensIn: number;
    tokensOut: number;
    underBilledRuns: number;
    runsWithoutUsage: number;
  };
  priceCoverage?: PriceCoverage[];
  byTask: { _id: string; calls: number; costUsd: number; tokensIn: number; tokensOut: number }[];
  runs: Run[];
}

const num = (n: number) => n.toLocaleString("en-MY");

export default function AdminUsagePage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetch("/api/admin/usage?limit=100");
    if (res.status === 403) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    const json = await res.json();
    if (json.ok) setData(json.data);
    else setError(json.error?.message ?? "Could not load usage.");
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (forbidden) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Admins only.
        </CardContent>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const s = data?.summary;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Usage &amp; margin</h1>
          <p className="text-sm text-muted-foreground">
            Estimated charge vs. what the AI providers actually billed.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          <span className="ml-2">Refresh</span>
        </Button>
      </div>

      {error && (
        <Card>
          <CardContent className="p-4 text-sm text-red-600">{error}</CardContent>
        </Card>
      )}

      {s && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Credits charged</CardDescription>
                <CardTitle className="text-2xl">{num(s.creditsCharged)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Actual AI spend</CardDescription>
                <CardTitle className="text-2xl">${s.actualCostUsd.toFixed(4)}</CardTitle>
              </CardHeader>
              <CardContent className="pt-0 text-xs text-muted-foreground">
                = {s.actualCreditsEquivalent} credits of cost
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>AI as % of revenue</CardDescription>
                <CardTitle className="text-2xl">
                  {s.aiShareOfRevenuePct === null ? "—" : `${s.aiShareOfRevenuePct}%`}
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0 text-xs text-muted-foreground">
                margin {num(s.marginCredits)} credits
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Coverage</CardDescription>
                <CardTitle className="text-2xl">
                  {s.recordedAttempts}/{s.totalAttempts}
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0 text-xs text-muted-foreground">
                {s.coveragePct ?? 0}% of attempts have real usage recorded
              </CardContent>
            </Card>
          </div>

          {(s.underBilledRuns > 0 || s.runsWithoutUsage > 0) && (
            <Card className="border-amber-300">
              <CardContent className="flex items-start gap-3 p-4 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="space-y-1">
                  {s.underBilledRuns > 0 && (
                    <p>
                      <strong>{s.underBilledRuns}</strong> run(s) cost more than was charged — the
                      600k-character estimate cap capped the price but not the spend.
                    </p>
                  )}
                  {s.runsWithoutUsage > 0 && (
                    <p>
                      <strong>{s.runsWithoutUsage}</strong> run(s) returned no token usage (provider
                      omits the field) — those are invisible to margin analysis.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Price coverage</CardTitle>
              <CardDescription>
                Which price row each enabled provider is actually costed at. A provider with no exact
                row is priced at “default”, which may not match what it really charges.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Provider</th>
                    <th className="px-4 py-2 font-medium">Price row</th>
                    <th className="px-4 py-2 font-medium text-right">In $/1M</th>
                    <th className="px-4 py-2 font-medium text-right">Out $/1M</th>
                    <th className="px-4 py-2 font-medium text-right">Cached $/1M</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.priceCoverage ?? []).map((p) => (
                    <tr key={p.providerId} className="border-b last:border-0">
                      <td className="px-4 py-2">
                        <span className="font-medium">{p.name}</span>
                        <span className="ml-2 font-mono text-xs text-muted-foreground">{p.providerId}</span>
                      </td>
                      <td className="px-4 py-2">
                        {p.exactMatch ? (
                          <Badge variant="secondary">exact</Badge>
                        ) : (
                          <Badge variant="destructive">default fallback</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">${p.priceUsed.inputUsdPerM}</td>
                      <td className="px-4 py-2 text-right">${p.priceUsed.outputUsdPerM}</td>
                      <td className="px-4 py-2 text-right text-muted-foreground">
                        {p.priceUsed.cachedInputUsdPerM === undefined
                          ? `same ($${p.priceUsed.inputUsdPerM})`
                          : `$${p.priceUsed.cachedInputUsdPerM}`}
                      </td>
                    </tr>
                  ))}
                  {(data?.priceCoverage ?? []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                        No enabled providers configured.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Where the tokens go</CardTitle>
              <CardDescription>Actual spend by pipeline stage.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Task</th>
                    <th className="px-4 py-2 font-medium text-right">Calls</th>
                    <th className="px-4 py-2 font-medium text-right">Tokens in</th>
                    <th className="px-4 py-2 font-medium text-right">Tokens out</th>
                    <th className="px-4 py-2 font-medium text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.byTask ?? []).map((t) => (
                    <tr key={t._id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-mono text-xs">{t._id}</td>
                      <td className="px-4 py-2 text-right">{num(t.calls)}</td>
                      <td className="px-4 py-2 text-right">{num(t.tokensIn)}</td>
                      <td className="px-4 py-2 text-right">{num(t.tokensOut)}</td>
                      <td className="px-4 py-2 text-right">${t.costUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                  {(data?.byTask ?? []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                        No usage recorded yet — new processing runs will appear here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent runs</CardTitle>
              <CardDescription>Estimate vs actual, newest first.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Project</th>
                    <th className="px-4 py-2 font-medium text-right">Charged</th>
                    <th className="px-4 py-2 font-medium text-right">Actual (cr)</th>
                    <th className="px-4 py-2 font-medium text-right">Margin</th>
                    <th className="px-4 py-2 font-medium text-right">Tokens</th>
                    <th className="px-4 py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {(data?.runs ?? []).map((r, i) => (
                    <tr key={`${r.projectId}-${r.attempt}-${i}`} className="border-b last:border-0">
                      <td className="px-4 py-2 font-mono text-xs">
                        {r.projectId.slice(-6)}#{r.attempt}
                      </td>
                      <td className="px-4 py-2 text-right">{r.creditsCharged || "—"}</td>
                      <td className="px-4 py-2 text-right">{r.actualCreditsEquivalent}</td>
                      <td className="px-4 py-2 text-right">
                        {r.marginCredits === null ? "—" : r.marginCredits}
                      </td>
                      <td className="px-4 py-2 text-right text-xs text-muted-foreground">
                        {num(r.actualTokensIn)} / {num(r.actualTokensOut)}
                      </td>
                      <td className="px-4 py-2">
                        {r.underBilled && <Badge variant="destructive">under-billed</Badge>}
                        {r.usageUnavailable && <Badge variant="secondary">no usage</Badge>}
                      </td>
                    </tr>
                  ))}
                  {(data?.runs ?? []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                        No reconciled runs yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
