"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { TenderTicker } from "@/components/tenders/tender-ticker";
import { FeaturedCarousel } from "@/components/tenders/featured-carousel";
import { tenderHref } from "@/lib/tender-slugs";

/**
 * Live tender strip for the client-side landing variants.
 *
 * `video-hero` is a client component with its own styling and no LandingShell,
 * so it cannot render the server-side LiveTenders section. This fetches the
 * same small payload from /api/tenders/featured instead.
 *
 * It renders NOTHING until the data arrives, and nothing at all if the fetch
 * fails. A marketing page must never be taken down — or visibly broken — by a
 * data dependency it does not control.
 *
 * `compact` is the sidebar shape used inside the STEPS section: no ticker (a
 * marquee looks broken in a half-width column) and no outer padding, because
 * the parent grid already supplies it.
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
  href: string;
}

interface Payload {
  total: number;
  closingSoon: number;
  tenders: FeaturedTender[];
}

export function LiveTenderStrip({ compact = false }: { compact?: boolean }) {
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

  const body = (
    <>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#1570D1]">
            Peluang tender langsung
          </p>
          <p className="mt-1 text-sm font-bold text-[#131922]">
            {data.total.toLocaleString()} tender dibuka sekarang
          </p>
        </div>
        <Link
          href="/tenders"
          className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#1570D1] underline-offset-4 hover:underline"
        >
          Semua
          <ArrowRight className="h-3 w-3" />
        </Link>
      </div>

      <div className="mt-3">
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
            href: t.href,
          }))}
        />
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-[#5D646F]">
        {data.closingSoon > 0 && (
          <span className="font-medium text-destructive">
            {data.closingSoon} tamat dalam 7 hari.{" "}
          </span>
        )}
        Sumber data disusun oleh PERSIS. Percuma dilihat, tanpa akaun.
      </p>
    </>
  );

  // Compact: no ticker, no outer chrome — it sits inside the STEPS grid.
  if (compact) return <div>{body}</div>;

  return (
    <div>
      <TenderTicker
        items={data.tenders.map((t) => ({
          ref: t.href,
          noTender: t.noTender,
          projectName: t.projectName,
          daysToClose: t.daysToClose,
          closingDateIso: t.closingDateIso,
        }))}
      />
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">{body}</div>
    </div>
  );
}
