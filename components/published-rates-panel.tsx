"use client";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Loader2 } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui";

interface ScheduleState {
  key: string;
  rows: number;
  latestEffective: string | null;
}

interface RefreshState {
  lastRefresh: { at: string; result: unknown } | null;
  schedules: ScheduleState[];
}

interface RunResult {
  totalWritten: number;
  durationMs: number;
  schedules: { key: string; label: string; rowsRead: number; rowsWritten: number; error?: string }[];
}

/**
 * The published rate schedules.
 *
 * These are refreshed automatically once a week. This panel shows what the
 * library currently holds and lets an admin force a refresh when the publisher
 * changes a schedule.
 */
export function PublishedRatesPanel() {
  const [state, setState] = useState<RefreshState | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/price-refresh");
    if (res.status === 403) { setForbidden(true); return; }
    const json = await res.json();
    if (json.ok) setState(json.data as RefreshState);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function refresh() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/admin/price-refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run: true }),
      });
      const json = await res.json();
      if (json.ok) {
        setResult(json.data as RunResult);
        await load();
      } else {
        setError(json.error?.message ?? "Refresh failed.");
      }
    } catch (err) {
      setError(String(err));
    }
    setRunning(false);
  }

  if (forbidden) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="text-base">Published rate schedules</CardTitle>
          <CardDescription>
            Malaysia&rsquo;s published rate schedules, read from the publisher&rsquo;s tables and loaded into the
            benchmark library. Refreshed automatically once a week.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={refresh} disabled={running}>
          {running ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          Refresh now
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!state ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {state.lastRefresh
                ? `Last refreshed ${new Date(state.lastRefresh.at).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" })}.`
                : "Not refreshed yet."}
            </p>
            <div className="rounded-md border border-border">
              <table className="w-full text-xs">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Schedule</th>
                    <th className="px-3 py-2 font-medium text-right">Rows</th>
                    <th className="px-3 py-2 font-medium text-right">Latest rates</th>
                  </tr>
                </thead>
                <tbody>
                  {state.schedules.map((s) => (
                    <tr key={s.key} className="border-b last:border-0">
                      <td className="px-3 py-2 font-medium">{s.key}</td>
                      <td className="px-3 py-2 text-right">{s.rows}</td>
                      <td className="px-3 py-2 text-right text-muted-foreground">
                        {s.latestEffective
                          ? new Date(s.latestEffective).toLocaleDateString("en-MY", { dateStyle: "medium" })
                          : "—"}
                      </td>
                    </tr>
                  ))}
                  {state.schedules.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-3 py-6 text-center text-muted-foreground">
                        Nothing loaded yet — press “Refresh now”.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {result && (
          <div className="space-y-2 rounded-md border border-border p-3 text-xs">
            <p>
              Wrote <strong>{result.totalWritten}</strong> rows in {Math.round(result.durationMs / 1000)}s.
            </p>
            <div className="space-y-1">
              {result.schedules.map((s) => (
                <p key={s.key} className="flex items-center gap-2">
                  <Badge variant={s.error ? "destructive" : "secondary"}>{s.key}</Badge>
                  <span className="text-muted-foreground">
                    {s.error ? s.error.slice(0, 120) : `${s.rowsWritten} rows written (${s.rowsRead} read)`}
                  </span>
                </p>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
