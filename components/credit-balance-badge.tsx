"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Coins } from "lucide-react";
import { MIN_BALANCE_TO_PROCESS } from "@/lib/packages";
import { cn } from "@/lib/utils";

/** Fired anywhere in the app to force the badge to re-read the balance. */
export const CREDIT_BALANCE_REFRESH_EVENT = "persis:credit-balance-refresh";

/** Ask the header badge to refresh (e.g. after a top-up or after processing). */
export function refreshCreditBalance() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CREDIT_BALANCE_REFRESH_EVENT));
  }
}

/**
 * The customer's credit balance, shown in the app header on every page.
 *
 * Access is pay-as-you-go, so the balance is the number a customer checks
 * before starting work — it must be visible at all times while logged in.
 * It re-reads on navigation, on an explicit refresh event (top-up, processing
 * finished) and on a slow interval so a deduction made on another tab shows up
 * without a manual reload.
 */
export function CreditBalanceBadge() {
  const pathname = usePathname();
  const [balance, setBalance] = useState<number | null>(null);
  const [compAvailable, setCompAvailable] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/subscription", { cache: "no-store" });
      if (!res.ok) { setFailed(true); return; }
      const json = await res.json();
      if (json?.ok) {
        setBalance(json.data.creditBalance);
        setCompAvailable(Boolean(json.data.compCredit?.available));
        setFailed(false);
      }
    } catch {
      setFailed(true);
    }
  }, []);

  // Re-read on navigation and on an explicit refresh request.
  useEffect(() => { load(); }, [load, pathname]);
  useEffect(() => {
    const handler = () => { load(); };
    window.addEventListener(CREDIT_BALANCE_REFRESH_EVENT, handler);
    return () => window.removeEventListener(CREDIT_BALANCE_REFRESH_EVENT, handler);
  }, [load]);

  // Slow poll: another tab or a server-side refund should surface eventually.
  useEffect(() => {
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const low = balance !== null && !compAvailable && balance < MIN_BALANCE_TO_PROCESS;
  const title = failed
    ? "Could not read your balance — open Settings"
    : compAvailable
      ? `Balance: ${balance ?? 0} credits — plus one free tender available`
      : `Balance: ${balance ?? 0} credits — a tender needs at least ${MIN_BALANCE_TO_PROCESS}`;

  return (
    <Link
      href="/settings"
      title={title}
      aria-label={title}
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        low
          ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15"
          : "border-border bg-muted/60 text-foreground hover:bg-muted"
      )}
    >
      <Coins size={13} className="shrink-0" />
      {balance === null ? (
        <span className="tabular-nums text-muted-foreground">—</span>
      ) : (
        <span className="tabular-nums">
          {balance.toLocaleString("en-MY", { maximumFractionDigits: 1 })}
          <span className="ml-0.5 font-normal text-muted-foreground">cr</span>
        </span>
      )}
      {compAvailable && (
        <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
          FREE
        </span>
      )}
    </Link>
  );
}
