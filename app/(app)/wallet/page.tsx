"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Input, Skeleton, Spinner } from "@/components/ui";
import { formatMYR } from "@/lib/utils";
import { refreshCreditBalance } from "@/components/credit-balance-badge";
import {
  TOP_UP_OPTIONS, MIN_BALANCE_TO_PROCESS, COMP_CREDIT_SEN, SEN_PER_CREDIT,
} from "@/lib/packages";

interface CompCredit { available: boolean; valueSen: number; usedAt: string | null }
interface Payment {
  _id: string; plan: string; interval: string; amount: number; status: string; createdAt: string; providerRef: string;
}
interface CreditEntry {
  _id: string; type: "grant" | "deduction" | "refund" | "adjustment"; amount: number; reason: string;
  projectId: string | null; createdAt: string;
  meta: { multiplier?: number; costUsd?: number; provider?: string; model?: string; compAppliedSen?: number } | null;
}

const ENTRY_LABEL: Record<CreditEntry["type"], string> = {
  grant: "Top-up",
  deduction: "Processing",
  refund: "Refund",
  adjustment: "Adjustment",
};

function fmtCredits(n: number): string {
  return `${n < 0 ? "−" : "+"}${Math.abs(n).toLocaleString("en-MY", { maximumFractionDigits: 1 })}`;
}

/**
 * The wallet page — where a customer tops up and reviews their spending.
 *
 * Consolidated here (rather than buried in the Settings form) because buying
 * credits is a routine, repeatable action: the balance, the purchase options
 * and the full ledger sit on one screen. Settings keeps the profile form and
 * links here for anything money-related.
 */
export default function WalletPage() {
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [creditBalance, setCreditBalance] = useState<number>(0);
  const [canProcess, setCanProcess] = useState(false);
  const [compCredit, setCompCredit] = useState<CompCredit | null>(null);
  const [creditHistory, setCreditHistory] = useState<CreditEntry[] | null>(null);
  const [payMethods, setPayMethods] = useState<{ chip_fpx: boolean; duitnow_qr: boolean; tngd?: boolean }>({
    chip_fpx: false,
    duitnow_qr: false,
    tngd: false,
  });
  const [topUps, setTopUps] = useState<{ key: string; price: number; credits: number; label: string }[]>(
    TOP_UP_OPTIONS.map((o) => ({ key: o.key, price: o.price, credits: o.credits, label: o.label }))
  );
  const [payStarting, setPayStarting] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [returnNotice, setReturnNotice] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState("");
  const [couponApplied, setCouponApplied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/subscription", { cache: "no-store" });
    const json = await res.json();
    if (json.ok) {
      setPayments(json.data.payments);
      setCreditBalance(json.data.creditBalance);
      setCanProcess(Boolean(json.data.canProcess));
      setCompCredit(json.data.compCredit ?? null);
      setCreditHistory(json.data.creditHistory);
      if (json.data.paymentMethods) setPayMethods(json.data.paymentMethods);
      if (Array.isArray(json.data.topUps) && json.data.topUps.length) setTopUps(json.data.topUps);
    }
    setLoaded(true);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Returning from the hosted checkout: poll the server until the payment
  // settles (the signed callback is authoritative; this is the happy path).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const gateway = params.get("payment");
    if (gateway !== "payhalal" && gateway !== "chip" && gateway !== "tngd") return;
    const order = params.get("order");
    const label = gateway === "chip" ? "Chip" : gateway === "tngd" ? "Touch 'n Go" : "PayHalal";
    if (params.get("result") === "failure") {
      setReturnNotice("The payment was not completed — no charge was made. You can try again whenever you're ready.");
      window.history.replaceState({}, "", window.location.pathname);
      return;
    }
    setReturnNotice(`Confirming your ${label} payment…`);
    window.history.replaceState({}, "", window.location.pathname);

    let attempts = 0;
    const timer = setInterval(async () => {
      attempts++;
      let verified = false;
      if (order) {
        const res = await fetch("/api/payments/verify", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ providerRef: order }),
        });
        const json = await res.json();
        verified = Boolean(json.ok && json.data?.verified);
      }
      if (verified) {
        clearInterval(timer);
        setReturnNotice("Payment received — your credits are in your wallet.");
        refreshCreditBalance();
        load();
      } else if (attempts >= 12) {
        clearInterval(timer);
        setReturnNotice(`${label} is still confirming your payment. Your credits will appear automatically once it completes.`);
        load();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  function choosePayment(plan: string) {
    setError(null);
    setPayError(null);
    if (loaded && !payMethods.chip_fpx) {
      setError("Online payment is temporarily unavailable. Please try again shortly or contact support.");
      return;
    }
    startPayment(plan);
  }

  async function startPayment(plan: string) {
    setError(null);
    setPayError(null);
    setPayStarting(plan);
    try {
      const res = await fetch("/api/payments/initiate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, interval: "monthly", couponCode: couponApplied ?? undefined, method: "chip_fpx" }),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        setPayError(json?.error?.message ?? "Could not start the payment. Please try again.");
        if (["NOT_FOUND", "INACTIVE", "EXHAUSTED", "NOT_STARTED", "EXPIRED", "NOT_ELIGIBLE"].includes(json?.error?.code)) setCouponApplied(null);
        return;
      }
      if (json.data?.redirectUrl) { window.location.href = json.data.redirectUrl; return; }
      setPayError("The payment page could not be opened. Please try again.");
    } catch {
      setPayError("Network error — please check your connection and try again.");
    } finally {
      setPayStarting(null);
    }
  }

  /**
   * Touch 'n Go: prefer TNGD web acquiring when configured — it issues a
   * cashier page with the amount already set, so the customer keys nothing.
   * Otherwise fall back to the static-QR bridge page at /wallet/tng.
   */
  async function startTngPayment(plan: string) {
    setError(null);
    setPayError(null);
    if (payMethods.tngd) {
      setPayStarting(plan);
      try {
        const res = await fetch("/api/payments/initiate", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan, interval: "monthly", couponCode: couponApplied ?? undefined, method: "tngd" }),
        });
        const json = await res.json().catch(() => null);
        if (!json?.ok) {
          setPayError(json?.error?.message ?? "Could not start the Touch 'n Go payment. Please try again.");
          if (["NOT_FOUND", "INACTIVE", "EXHAUSTED", "NOT_STARTED", "EXPIRED", "NOT_ELIGIBLE"].includes(json?.error?.code)) setCouponApplied(null);
          return;
        }
        // The customer must see the discount BEFORE leaving for the cashier
        // page — the amount there is already the discounted one, so showing
        // it here is what makes the figure explainable.
        const d = json.data;
        if (typeof d?.discountSen === "number" && d.discountSen > 0) {
          const base = ((d.amountSen ?? 0) + d.discountSen) / 100;
          const pay = (d.payableSen ?? d.amountSen ?? 0) / 100;
          setReturnNotice(
            `Touch 'n Go discount applied: you pay RM ${pay.toFixed(2)} instead of RM ${base.toFixed(2)} — ` +
              `a discount of RM ${(d.discountSen / 100).toFixed(2)}. You still receive the full credits.`
          );
        }
        if (json.data?.redirectUrl) { window.location.href = json.data.redirectUrl; return; }
        setPayError("The Touch 'n Go payment page could not be opened. Please try again.");
      } catch {
        setPayError("Network error — please check your connection and try again.");
      } finally {
        setPayStarting(null);
      }
      return;
    }
    const q = new URLSearchParams({ plan, label: plan, credits: "" });
    if (couponApplied) q.set("coupon", couponApplied);
    window.location.href = `/wallet/tng?${q.toString()}`;
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Wallet</h1>
        <p className="text-sm text-muted-foreground">Top up credits, review your balance and see every purchase.</p>
      </div>

      {/* Balance + no-expiry remark */}
      <Card className={!canProcess ? "border-warning/50" : undefined}>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Current balance</CardTitle>
          <CardDescription>
            <strong className="text-foreground">Credits never expire.</strong> Whatever you buy stays in your
            account until you process a tender — there is nothing to use up before a deadline.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!loaded ? <Skeleton className="h-16 w-full" /> : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-4xl font-bold tabular-nums">
                  {creditBalance.toLocaleString("en-MY", { maximumFractionDigits: 1 })}
                  <span className="ml-1.5 text-sm font-normal text-muted-foreground">credits</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {canProcess
                    ? `Ready to process — each tender starts at ${MIN_BALANCE_TO_PROCESS} credits.`
                    : `A balance of at least ${MIN_BALANCE_TO_PROCESS} credits is required to process a tender.`}
                </p>
              </div>
              <Badge variant={canProcess ? "success" : "secondary"}>
                {canProcess ? "Ready" : `Needs ${MIN_BALANCE_TO_PROCESS} credits`}
              </Badge>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Complimentary credit */}
      {compCredit && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Complimentary tender credit</CardTitle>
            <CardDescription>
              One free tender is bundled with every account — worth {COMP_CREDIT_SEN / SEN_PER_CREDIT} credits.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {compCredit.available ? (
              <p>
                <strong>Available.</strong> A true PDF of up to 20 pages is processed at no charge. A larger
                document uses this credit plus your balance for the difference.
              </p>
            ) : (
              <p className="text-muted-foreground">
                <strong className="text-foreground">Used</strong>
                {compCredit.usedAt ? ` on ${new Date(compCredit.usedAt).toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric" })}` : ""}.
                {" "}Tenders are now charged to your wallet.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Purchase */}
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Buy credits</h2>
          <div className="flex items-center gap-2">
            {couponApplied ? (
              <>
                <Badge variant="success">Coupon {couponApplied} applied</Badge>
                <Button size="sm" variant="ghost" onClick={() => setCouponApplied(null)}>Remove</Button>
              </>
            ) : (
              <>
                <Input
                  className="w-40 uppercase"
                  placeholder="Coupon code"
                  aria-label="Coupon code"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                />
                <Button size="sm" variant="outline" disabled={couponInput.trim().length < 3}
                  onClick={() => { setCouponApplied(couponInput.trim().toUpperCase()); setError(null); }}>
                  Apply
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {topUps.map((t) => (
            <Card key={t.key}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{t.label}</CardTitle>
                <CardDescription>{t.credits} credits</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">{formatMYR(t.price)} · 1 credit = RM 1</p>
                <div className="mt-3 space-y-2">
                  <Button
                    className="w-full"
                    disabled={!!payStarting || !payMethods.chip_fpx}
                    onClick={() => choosePayment(t.key)}
                  >
                    {payStarting === t.key && <Spinner />}
                    Pay by FPX
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={!!payStarting || (!payMethods.tngd && !payMethods.duitnow_qr)}
                    onClick={() => startTngPayment(t.key)}
                  >
                    {payStarting === t.key && <Spinner />}
                    Touch &apos;n Go
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          FPX online banking via CHIP Collect, or Touch &apos;n Go / DuitNow QR. Credits are added to your balance
          as soon as the payment completes.
        </p>
        {error && <p role="alert" className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        {payError && <p role="alert" className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{payError}</p>}
        {returnNotice && <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{returnNotice}</p>}
      </div>

      {/* Purchase history */}
      <div>
        <h2 className="mb-4 text-lg font-semibold">Previous purchases</h2>
        {!loaded ? <Skeleton className="h-24 w-full" /> : payments && payments.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Top-up</th>
                  <th className="px-4 py-3 font-medium">Credits</th>
                  <th className="hidden px-4 py-3 font-medium sm:table-cell">Reference</th>
                  <th className="px-4 py-3 text-right font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {payments.map((p) => {
                  const opt = topUps.find((t) => t.key === p.plan);
                  return (
                    <tr key={p._id}>
                      <td className="px-4 py-3 text-muted-foreground">{new Date(p.createdAt).toLocaleString("en-MY")}</td>
                      <td className="px-4 py-3">{opt ? opt.label : p.plan}</td>
                      <td className="px-4 py-3 tabular-nums">{opt ? `${opt.credits}` : "—"}</td>
                      <td className="hidden px-4 py-3 font-mono text-xs text-muted-foreground sm:table-cell">{p.providerRef}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatMYR(p.amount)}</td>
                      <td className="px-4 py-3">
                        <Badge variant={p.status === "verified" ? "success" : p.status === "failed" || p.status === "expired" ? "destructive" : "secondary"}>
                          {p.status === "verified" ? "paid" : p.status}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No purchases yet" description="Your top-ups will appear here once you buy credits." />
        )}
      </div>

      {/* Full ledger */}
      <div>
        <h2 className="mb-4 text-lg font-semibold">Credit history</h2>
        <p className="mb-3 text-sm text-muted-foreground">Every movement in your balance — top-ups, refunds and tender charges.</p>
        {!loaded ? <Skeleton className="h-24 w-full" /> : creditHistory && creditHistory.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                  <th className="px-4 py-3 text-right font-medium">Credits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {creditHistory.map((c) => (
                  <tr key={c._id}>
                    <td className="px-4 py-3 text-muted-foreground">{new Date(c.createdAt).toLocaleString("en-MY")}</td>
                    <td className="px-4 py-3"><Badge variant={c.type === "deduction" ? "secondary" : "default"}>{ENTRY_LABEL[c.type]}</Badge></td>
                    <td className="px-4 py-3">{c.reason}</td>
                    <td className={`px-4 py-3 text-right font-medium tabular-nums ${c.amount < 0 ? "text-destructive" : "text-success"}`}>{fmtCredits(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No credit transactions yet" description="Top-ups and tender charges will appear here." />
        )}
      </div>
    </div>
  );
}
