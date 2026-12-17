"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Spinner } from "@/components/ui";

interface CheckoutState {
  providerRef: string;
  qrPayload: string;
  qrDataUrl: string;
  amountSen: number;
  discountSen: number;
  payableSen: number;
  expiresAt: string;
  planLabel: string;
  credits: number;
}

function mmss(msRemaining: number): string {
  const total = Math.max(0, Math.floor(msRemaining / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Touch 'n Go QR checkout.
 *
 * The customer transfers the EXACT amount shown (base + a small sen offset),
 * then waits. Nothing on this page can confirm the transfer — confirmation
 * arrives out of band, when the merchant's phone forwards the TNG notification
 * to /api/payments/notify. So the screen polls /api/payments/verify, which is
 * the server asking the database whether the notification bridge has already
 * matched this order.
 */
export default function TngCheckoutPage() {
  const router = useRouter();
  const [state, setState] = useState<CheckoutState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [remaining, setRemaining] = useState<number>(0);
  const [starting, setStarting] = useState(true);
  const startedRef = useRef(false);

  // Start the checkout once. The params come from the wallet page so a refresh
  // re-uses the same attempt rather than quietly opening a second ordered slot.
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const plan = params.get("plan");
    const couponCode = params.get("coupon") ?? undefined;
    if (!plan) {
      setError("No top-up amount was selected. Go back to the wallet and choose one.");
      setStarting(false);
      return;
    }

    (async () => {
      try {
        const res = await fetch("/api/payments/initiate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan, couponCode, method: "duitnow_qr" }),
        });
        const json = await res.json().catch(() => null);
        if (!json?.ok) {
          setError(json?.error?.message ?? "Could not start the Touch 'n Go payment. Please try again.");
          return;
        }
        const d = json.data;
        // Render the QR server-side so the page does not need a QR library in
        // the browser bundle.
        const qrRes = await fetch("/api/payments/qr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ providerRef: d.providerRef }),
        });
        const qrJson = await qrRes.json().catch(() => null);
        setState({
          providerRef: d.providerRef,
          qrPayload: d.qrPayload,
          qrDataUrl: qrJson?.ok ? qrJson.data.dataUrl : "",
          amountSen: d.amountSen,
          discountSen: d.discountSen,
          payableSen: d.payableSen,
          expiresAt: d.expiresAt,
          planLabel: params.get("label") ?? "",
          credits: Number(params.get("credits") ?? 0),
        });
      } catch {
        setError("Network error — please check your connection and try again.");
      } finally {
        setStarting(false);
      }
    })();
  }, []);

  // Countdown to slot release.
  useEffect(() => {
    if (!state) return;
    const end = new Date(state.expiresAt).getTime();
    const tick = () => setRemaining(end - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [state]);

  // Poll for confirmation. The bridge is out of band, so the page can only ask.
  const checkPaid = useCallback(async () => {
    if (!state || paid) return;
    try {
      const res = await fetch("/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerRef: state.providerRef }),
      });
      const json = await res.json().catch(() => null);
      if (json?.ok && json.data?.verified) setPaid(true);
    } catch {
      // A failed poll is not an error the customer can act on; the next tick retries.
    }
  }, [state, paid]);

  useEffect(() => {
    if (!state || paid) return;
    const id = setInterval(checkPaid, 4000);
    return () => clearInterval(id);
  }, [state, paid, checkPaid]);

  const expired = state ? remaining <= 0 : false;

  if (starting) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-10">
        <Card>
          <CardContent className="flex items-center gap-3 py-10">
            <Spinner />
            <span className="text-sm text-muted-foreground">Preparing your Touch &apos;n Go payment…</span>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-10">
        <Card className="border-warning/50">
          <CardHeader>
            <CardTitle className="text-base">Payment could not start</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => router.push("/wallet")}>Back to wallet</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (paid) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-10">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payment received</CardTitle>
            <CardDescription>
              Your credits are in your wallet{state?.credits ? ` — ${state.credits.toLocaleString()} added` : ""}.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Button onClick={() => router.push("/wallet")}>Back to wallet</Button>
            <Button variant="outline" onClick={() => router.push("/dashboard")}>Go to dashboard</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const payableMyr = state ? (state.payableSen / 100).toFixed(2) : "0.00";
  const baseMyr = state ? (state.amountSen / 100).toFixed(2) : "0.00";

  return (
    <div className="mx-auto max-w-lg space-y-6 py-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Pay with Touch &apos;n Go</h1>
        <p className="text-sm text-muted-foreground">
          Scan the QR in your TNG eWallet app, or in any banking app that supports DuitNow.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base">Transfer exactly RM {payableMyr}</CardTitle>
            <Badge variant={expired ? "secondary" : "success"}>
              {expired ? "Expired" : `${mmss(remaining)} left`}
            </Badge>
          </div>
          <CardDescription>
            This amount is unique to your order so the payment is matched to you automatically. Transferring a
            different amount will delay your credits.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state?.qrDataUrl ? (
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={state.qrDataUrl}
                alt="Touch 'n Go / DuitNow QR code"
                width={260}
                height={260}
                className="rounded-lg border bg-white p-2"
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              The QR could not be displayed. Transfer to the account shown in your wallet instead.
            </p>
          )}

          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            After scanning, <strong>type the amount manually</strong> — the QR does not carry it. Enter{" "}
            <strong className="tabular-nums">RM {payableMyr}</strong> exactly.
          </div>

          <dl className="space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Top-up price</dt>
              <dd className="font-medium">RM {baseMyr}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Touch &apos;n Go discount</dt>
              <dd className="font-medium text-emerald-600">
                − RM {state ? (state.discountSen / 100).toFixed(2) : "0.00"}
              </dd>
            </div>
            <div className="flex justify-between border-t pt-2">
              <dt className="font-medium">Total to pay</dt>
              <dd className="font-bold tabular-nums">RM {payableMyr}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Credits you receive</dt>
              <dd className="font-medium">{state?.credits ? state.credits.toLocaleString() : "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Reference</dt>
              <dd className="font-mono text-xs">{state?.providerRef}</dd>
            </div>
          </dl>

          <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
            You pay <strong>RM {payableMyr}</strong> instead of RM {baseMyr} — a discount of RM{" "}
            {state ? (state.discountSen / 100).toFixed(2) : "0.00"} — and still receive the full{" "}
            {state?.credits ? state.credits.toLocaleString() : ""} credits.
          </p>

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {expired ? (
              <span>
                This checkout expired and released its amount. Start a new one from the wallet.
              </span>
            ) : (
              <>
                <Spinner />
                <span>Waiting for your transfer… this page updates on its own.</span>
              </>
            )}
          </div>

          {expired && (
            <Button className="w-full" onClick={() => router.push("/wallet")}>
              Start again
            </Button>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Your TNG eWallet will show the merchant name from our registered DuitNow QR. If the amount does not match
        exactly, the payment is held for review instead of being credited automatically.
      </p>
    </div>
  );
}
