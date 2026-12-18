"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { TenderTicker } from "@/components/tenders/tender-ticker";
import { FeaturedCarousel } from "@/components/tenders/featured-carousel";

/**
 * Live tender strip for the client-side landing variants.
 *
 * `video-hero` is a client component with its own dark full-bleed styling and
 * no LandingShell, so it cannot render the server-side LiveTenders section.
 * This fetches the same small payload from /api/tenders/featured instead.
 *
 * It renders NOTHING until the data arrives, and nothing at all if the fetch
 * fails. A marketing page must never be taken down — or visibly broken — by a
 * data dependency it does not control.
 */

interface FeaturedTender {
  noTender: string;
  projectName: string;
  agency: string;
  ministry?: string;
  kategori: string;
  closingDateIso: string;
  daysToClose: number;
  hargaIndikatif?: string;
  gredCidb?: string;
  bidangPenuh?: string;
  jenisTender?: string;
  source: string;
}

interface Payload {
  total: number;
  closingSoon: number;
  tenders: FeaturedTender[];
}

export function LiveTenderStrip({ dark = false }: { dark?: boolean }) {
  const [data, setData] = useState<Payload | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/tenders/featured", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; data?: Payload }) => {
        if (alive && j?.ok && j.data?.tenders?.length) setData(j.data);
      })
      .catch(() => {
        /* silent: the strip is an enhancement, not content */
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return null;

  return (
    <div className={dark ? "bg-[#05080F] text-white" : "bg-background text-foreground"}>
      <TenderTicker
        items={data.tenders.map((t) => ({
          ref: t.source + t.noTender,
          noTender: t.noTender,
          projectName: t.projectName,
          daysToClose: t.daysToClose,
          closingDateIso: t.closingDateIso,
        }))}
      />

      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight sm:text-xl">
              {data.total.toLocaleString()} tender dibuka sekarang
            </h2>
            <p className={`mt-1 text-sm ${dark ? "text-white/60" : "text-muted-foreground"}`}>
              JKR dan MyProcurement. Percuma untuk dilihat — tanpa akaun.
            </p>
          </div>
          <Link
            href="/tenders"
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition ${
              dark
                ? "border-white/20 hover:bg-white/10"
                : "border-border hover:bg-muted"
            }`}
          >
            Lihat semua
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-4">
          <FeaturedCarousel
            items={data.tenders.map((t) => ({
              noTender: t.noTender,
              projectName: t.projectName,
              agency: t.agency,
              ministry: t.ministry,
              kategori: t.kategori,
              closingDateIso: t.closingDateIso,
              daysToClose: t.daysToClose,
              hargaIndikatif: t.hargaIndikatif,
              gredCidb: t.gredCidb,
              bidangPenuh: t.bidangPenuh,
              jenisTender: t.jenisTender,
              source: t.source,
            }))}
          />
        </div>

        <p className={`mt-3 text-[11px] ${dark ? "text-white/40" : "text-muted-foreground"}`}>
          {data.closingSoon > 0 && (
            <span className="mr-1 font-medium text-destructive">
              {data.closingSoon} tamat dalam 7 hari ·
            </span>
          )}
          Sumber: JKR dan MyProcurement. PERSIS tidak bergabung dengan mana-mana agensi kerajaan.
        </p>
      </div>
    </div>
  );
}
