"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";

interface PromoInfo { active: boolean; trialDays?: number; credits?: number; endsAt?: string }
interface FreeOffer { active: boolean; endsAt: string | null; credits: number; regularPriceSen: number }

/**
 * Landing-page promo banner.
 *
 * The free Starter launch offer takes priority; the older sign-up promo remains
 * as a fallback so re-enabling it in admin still shows something.
 */
export function PromoBanner({ locale = "en" }: { locale?: "en" | "ms" }) {
  const [promo, setPromo] = useState<PromoInfo | null>(null);
  const [free, setFree] = useState<FreeOffer | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/free-starter").then((r) => r.json()).catch(() => null),
      fetch("/api/promo").then((r) => r.json()).catch(() => null),
    ]).then(([f, p]) => {
      if (f?.ok) setFree(f.data);
      if (p?.ok) setPromo(p.data);
    });
  }, []);

  const ms = locale === "ms";
  const fmt = (d: string) => new Date(d).toLocaleDateString(ms ? "ms-MY" : "en-MY", {
    day: "numeric", month: "long", year: "numeric",
  });

  if (free?.active) {
    return (
      <div className="bg-primary px-4 py-2.5 text-center text-sm text-primary-foreground">
        <Sparkles size={14} className="mr-1.5 inline-block -mt-0.5" />
        {ms ? (
          <>
            <strong>Tawaran pelancaran:</strong> Satu projek <strong>PERCUMA</strong> — PDF sehingga 20 muka surat, plus {free.credits} kredit
            {free.endsAt ? ` sehingga ${fmt(free.endsAt)}` : ""}.
            <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Tebus sekarang</Link>
          </>
        ) : (
          <>
            <strong>Launch offer:</strong> Starter is <strong>FREE</strong> — {free.credits} credits + 30-day access
            {free.endsAt ? ` until ${fmt(free.endsAt)}` : ""}.
            <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Claim it</Link>
          </>
        )}
      </div>
    );
  }

  if (!promo?.active) return null;
  const ends = promo.endsAt ? fmt(promo.endsAt) : null;

  return (
    <div className="bg-primary px-4 py-2.5 text-center text-sm text-primary-foreground">
      <Sparkles size={14} className="mr-1.5 inline-block -mt-0.5" />
      {ms ? (
        <>
          <strong>Tawaran pelancaran:</strong> daftar sekarang dan dapat {promo.trialDays} hari akses percuma
          {promo.credits ? ` + ${promo.credits.toLocaleString()} kredit` : ""}
          {ends ? ` — sehingga ${ends}.` : "."}
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Tebus</Link>
        </>
      ) : (
        <>
          <strong>Launch offer:</strong> sign up now and get {promo.trialDays} days of free access
          {promo.credits ? ` + ${promo.credits.toLocaleString()} free credits` : ""}
          {ends ? ` — until ${ends}.` : "."}
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Claim it</Link>
        </>
      )}
    </div>
  );
}