"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui";
import { PACKAGES } from "@/lib/packages";

interface FreeOffer { active: boolean; endsAt: string | null; credits: number; regularPriceSen: number }

/** Homepage section announcing the free Starter launch offer. */
export function FreeStarterOffer({ locale = "ms" }: { locale?: "en" | "ms" }) {
  const [offer, setOffer] = useState<FreeOffer | null>(null);

  useEffect(() => {
    fetch("/api/free-starter")
      .then((r) => r.json())
      .then((j) => { if (j.ok) setOffer(j.data); })
      .catch(() => {});
  }, []);

  if (!offer?.active) return null;
  const ms = locale === "ms";
  const ends = offer.endsAt
    ? new Date(offer.endsAt).toLocaleDateString(ms ? "ms-MY" : "en-MY", { day: "numeric", month: "long", year: "numeric" })
    : null;

  return (
    <section className="border-y border-border bg-primary/5 py-16">
      <div className="mx-auto max-w-4xl px-4 text-center">
        <span className="inline-flex rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold tracking-wide text-primary">
          {ms ? "TAWARAN PELANCARAN 2027" : "2027 LAUNCH OFFER"}
        </span>
        <h2 className="mt-4 text-3xl font-bold tracking-tight">
          {ms ? "Pakej Starter percuma untuk kontraktor" : "Free Starter for contractors"}
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-muted-foreground">
          {ms
            ? `Dapatkan ${PACKAGES.essential.credits} kredit dan akses 30 hari tanpa sebarang bayaran (biasanya RM ${(PACKAGES.essential.price / 100).toFixed(2)}). Untuk akaun yang belum mempunyai langganan aktif.${ends ? ` Tawaran berakhir pada ${ends}.` : ""}`
            : `Get ${PACKAGES.essential.credits} credits and 30-day access at no charge (normally RM ${(PACKAGES.essential.price / 100).toFixed(2)}). For accounts without an active subscription.${ends ? ` Offer ends ${ends}.` : ""}`}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link href="/register">
            <Button size="lg">
              {ms ? "Daftar & langgan percuma" : "Register & subscribe free"}
              <ArrowRight size={16} />
            </Button>
          </Link>
          <Link href="/login">
            <Button size="lg" variant="outline">
              {ms ? "Log masuk untuk menebus" : "Log in to claim"}
            </Button>
          </Link>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {ms ? "Satu tawaran percuma untuk setiap akaun." : "One free claim per account."}
        </p>
      </div>
    </section>
  );
}