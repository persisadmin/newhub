"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";

interface PromoInfo { active: boolean; trialDays?: number; credits?: number; endsAt?: string }

/**
 * Landing-page promo banner.
 *
 * There is exactly one signup offer: 30 days of access plus one free tender
 * project (PDF, max 20 pages). No credits are advertised or granted — the paid
 * access tiers must be purchased.
 */
export function PromoBanner({ locale = "en" }: { locale?: "en" | "ms" }) {
  const [promo, setPromo] = useState<PromoInfo | null>(null);

  useEffect(() => {
    fetch("/api/promo")
      .then((r) => r.json())
      .then((p) => { if (p?.ok) setPromo(p.data); })
      .catch(() => undefined);
  }, []);

  const ms = locale === "ms";
  const fmt = (d: string) => new Date(d).toLocaleDateString(ms ? "ms-MY" : "en-MY", {
    day: "numeric", month: "long", year: "numeric",
  });

  if (!promo?.active) return null;
  // An open-ended offer (no meaningful end date) must not print a year.
  const endMs = promo.endsAt ? new Date(promo.endsAt).getTime() : 0;
  const openEnded = !endMs || endMs > Date.now() + 3 * 365 * 24 * 60 * 60 * 1000;
  const ends = openEnded ? null : fmt(promo.endsAt as string);

  // The only signup offer: 30 days of access plus one free project.
  // Never advertise credits — the paid tiers must be purchased.
  return (
    <div className="bg-primary px-4 py-2.5 text-center text-sm text-primary-foreground">
      <Sparkles size={14} className="mr-1.5 inline-block -mt-0.5" />
      {ms ? (
        <>
          <strong>Tawaran pendaftaran:</strong> satu projek tender <strong>PERCUMA</strong> (PDF, maksimum 20 muka surat) dan {promo.trialDays} hari akses
          {ends ? ` — sehingga ${ends}.` : "."}
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Daftar</Link>
        </>
      ) : (
        <>
          <strong>New accounts:</strong> one <strong>free</strong> tender project (PDF, up to 20 pages) and {promo.trialDays} days of access
          {ends ? ` — until ${ends}.` : "."}
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Sign up</Link>
        </>
      )}
    </div>
  );
}