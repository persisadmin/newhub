"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Copy, Loader2 } from "lucide-react";

interface CheckoutState {
  providerRef: string;
  qrDataUrl: string;
  amountSen: number;
  discountSen: number;
  payableSen: number;
  expiresAt: string;
  credits: number;
}

const rm = (sen: number) => `RM ${(sen / 100).toFixed(2)}`;

function mmss(msRemaining: number): string {
  const total = Math.max(0, Math.floor(msRemaining / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Touch 'n Go QR checkout.
 *
 * The QR is STATIC and carries no amount: this merchant account rejects
 * dynamic (amount-bearing) DuitNow QRs outright, so the exact discounted
 * figure is displayed with a one-tap copy button and the customer types it
 * into the wallet app.
 *
 * Nothing on this page can confirm the transfer — confirmation arrives out of
 * band, when the merchant's phone forwards the TNG notification to
 * /api/payments/notify. The screen polls /api/payments/verify, which is the
 * server asking the database whether the bridge has already matched this
 * order, and flips to the paid state as soon as it has.
 */
export default function TngCheckoutPage() {
  const router = useRouter();
  const [state, setState] = useState<CheckoutState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [copied, setCopied] = useState(false);
  const [remaining, setRemaining] = useState<number>(0);
  const [starting, setStarting] = useState(true);
  const startedRef = useRef(false);

  // Start the checkout once per mount. A reload re-runs this and opens a
  // fresh slot (the previous unpaid attempt is expired server-side).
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
        // Render the QR server-side so the page needs no QR library and the
        // merchant identifiers never travel as plain text.
        const qrRes = await fetch("/api/payments/qr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ providerRef: d.providerRef }),
        });
        const qrJson = await qrRes.json().catch(() => null);
        setState({
          providerRef: d.providerRef,
          qrDataUrl: qrJson?.ok ? qrJson.data.dataUrl : "",
          amountSen: d.amountSen,
          discountSen: d.discountSen,
          payableSen: d.payableSen,
          expiresAt: d.expiresAt,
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
      // A failed poll is not something the customer can act on; the next retries.
    }
  }, [state, paid]);

  const expired = Boolean(state) && remaining <= 0 && !paid;

  useEffect(() => {
    if (!state || paid || expired) return;
    const id = setInterval(checkPaid, 4000);
    return () => clearInterval(id);
  }, [state, paid, expired, checkPaid]);

  /** Copy the bare number so it pastes straight into a banking app. */
  async function copyAmount() {
    if (!state) return;
    try {
      await navigator.clipboard.writeText((state.payableSen / 100).toFixed(2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard is blocked in some in-app browsers; the figure is on screen.
    }
  }

  const shell = "flex min-h-[70vh] items-center justify-center";

  if (starting) {
    return (
      <div className={shell}>
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 text-slate-200 shadow-2xl">
          <div className="flex items-center gap-3">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            <span className="text-sm text-slate-300">Preparing your Touch &apos;n Go payment…</span>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={shell}>
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-amber-500/40 bg-slate-900 text-slate-100 shadow-2xl">
          <div className="border-b border-slate-700/60 bg-slate-800/80 px-5 py-3">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-300">Payment could not start</span>
          </div>
          <div className="space-y-4 p-6">
            <p className="text-sm text-slate-300">{error}</p>
            <button
              onClick={() => router.push("/wallet")}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
            >
              Back to wallet
            </button>
          </div>
        </div>
      </div>
    );
  }

  const payableMyr = state ? (state.payableSen / 100).toFixed(2) : "0.00";

  return (
    <div className={shell}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 text-slate-100 shadow-2xl">
        {/* Top status bar & live countdown */}
        <div className="flex items-center justify-between border-b border-slate-700/60 bg-slate-800/80 px-5 py-3">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                paid ? "bg-emerald-400" : expired ? "bg-rose-500" : "animate-pulse bg-amber-400"
              }`}
            />
            <span className="text-xs font-medium uppercase tracking-wider text-slate-300">
              {paid ? "Payment Received" : expired ? "Expired" : "Awaiting Payment"}
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            <span className="font-mono text-xs font-bold text-amber-400">
              {paid ? "00:00" : mmss(remaining)}
            </span>
          </div>
        </div>

        {/* Order & discount breakdown */}
        <div className="p-6">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs text-slate-400">Order Reference</p>
              <p className="font-mono text-sm font-semibold text-slate-200">{state?.providerRef ?? "—"}</p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-400">
              Discount applied
            </span>
          </div>

          {/* Price comparison box */}
          <div className="mb-5 space-y-2 rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <div className="flex justify-between text-sm text-slate-400">
              <span>Original Price</span>
              <span className="line-through">{state ? rm(state.amountSen) : "—"}</span>
            </div>
            <div className="flex justify-between text-sm font-medium text-emerald-400">
              <span>Instant Discount</span>
              <span>{state ? `− ${rm(state.discountSen)}` : "—"}</span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
              <span className="text-sm font-semibold text-slate-200">Exact Amount to Pay</span>
              <div className="flex items-center gap-2">
                <span className="text-2xl font-extrabold tracking-tight text-white tabular-nums">
                  RM {payableMyr}
                </span>
                <button
                  onClick={copyAmount}
                  id="copy-btn"
                  title="Copy exact amount"
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition active:scale-95 ${
                    copied
                      ? "border-emerald-500 bg-slate-800 text-emerald-400"
                      : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                  }`}
                >
                  {copied ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? "Copied!" : "Copy"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* QR code section */}
          <div className="flex flex-col items-center">
            <div className="relative mb-3 rounded-2xl bg-white p-3.5 shadow-lg">
              <div className="mb-1.5 text-center">
                <span className="text-[11px] font-bold uppercase tracking-wider text-pink-600">
                  DuitNow QR / TNG eWallet
                </span>
              </div>

              <div className="flex h-48 w-48 items-center justify-center">
                {state?.qrDataUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={state.qrDataUrl}
                    alt="Touch 'n Go / DuitNow QR code"
                    width={185}
                    height={185}
                    className="h-[185px] w-[185px] object-contain"
                  />
                ) : (
                  <div className="h-[185px] w-[185px] animate-pulse rounded-md bg-slate-200" />
                )}
              </div>

              {/* Expired / Paid overlay */}
              {(paid || expired) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-slate-900/95 p-4 text-center">
                  {paid ? (
                    <>
                      <CheckCircle2 className="mb-2 h-9 w-9 text-emerald-400" />
                      <p className="text-base font-bold text-white">Payment Confirmed!</p>
                      <p className="mt-1 mb-3 text-xs text-slate-400">
                        Your credits are in your wallet
                        {state?.credits ? ` — ${state.credits.toLocaleString()} added` : ""}.
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => router.push("/wallet")}
                          className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
                        >
                          Back to wallet
                        </button>
                        <button
                          onClick={() => router.push("/dashboard")}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                        >
                          Dashboard
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <Clock className="mb-2 h-9 w-9 text-rose-400" />
                      <p className="text-base font-bold text-white">Session Expired</p>
                      <p className="mt-1 mb-3 text-xs text-slate-400">The discounted slot has been released.</p>
                      <button
                        onClick={() => window.location.reload()}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
                      >
                        Get New Discounted QR
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Warning notice */}
            {!paid && (
            <div className="flex w-full items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-left">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-xs leading-relaxed text-amber-200/90">
                After scanning, the app asks you to enter the amount — the QR cannot carry it. Transfer the{" "}
                <strong>exact discounted amount ({state ? rm(state.payableSen) : "—"})</strong>. Paying the original{" "}
                {state ? rm(state.amountSen) : "—"} will not trigger automatic fulfilment.
              </p>
            </div>
            )}
          </div>

          {/* Footer actions */}
          <div className="mt-5 flex items-center justify-between border-t border-slate-800/80 pt-4 text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              {!paid && !expired && <Loader2 className="h-3 w-3 animate-spin" />}
              {paid
                ? "Credits added to your wallet."
                : expired
                  ? "This checkout released its amount."
                  : "Auto-verifies in ~5–15 secs"}
            </span>
            {state?.qrDataUrl && !paid && !expired && (
              <a
                href={state.qrDataUrl}
                download={`persis-payment-${state.providerRef}.png`}
                className="font-medium text-indigo-400 hover:text-indigo-300"
              >
                Save QR Image
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
