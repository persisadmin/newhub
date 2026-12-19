import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, CalendarClock, Building2, Landmark, FileText } from "lucide-react";
import { getDb } from "@/lib/db";
import type { TenderRecord } from "@/lib/services/tenders";
import { sourceFromSlug } from "@/lib/tender-slugs";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ source: string; no: string }>;
}

async function load(source: string, no: string): Promise<TenderRecord | null> {
  try {
    const db = await getDb();
    return await db
      .collection<TenderRecord>("tenders")
      .findOne({ source: sourceFromSlug(decodeURIComponent(source)), noTender: decodeURIComponent(no) });
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { source, no } = await params;
  const t = await load(source, no);
  if (!t) return { title: "Tender not found — PERSIS" };
  return {
    title: `${t.projectName} — PERSIS`,
    description: `${t.agency || t.ministry}. Closes ${t.closingDateIso}. ${t.kategori}.`,
  };
}

export default async function TenderDetailPage({ params }: PageProps) {
  const { source, no } = await params;
  const t = await load(source, no);
  if (!t) notFound();

  const rows: Array<[string, string | undefined]> = [
    ["Tender / project no.", t.noTender],
    ["Category", t.kategoriPerolehan || t.kategori],
    ["Agency", t.agency],
    ["Ministry", t.ministry],
    ["CIDB grade", t.gredCidb],
    ["Bidang / specialisation", t.bidangPenuh || t.kodBidang],
    ["Tender type", t.jenisTender],
    ["Eligibility", t.tarafKelayakan],
    ["Bumiputera status", t.tarafBumiputera],
    ["Indicative price", t.hargaIndikatif],
    ["Document price", t.hargaDokumen],
    ["Site visit", t.lawatanTapak],
    ["Briefing", t.taklimatTapak],
  ];

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-4 py-8">
        <Link
          href="/tenders"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All tenders
        </Link>

        <h1 className="mt-4 text-xl font-bold leading-snug sm:text-2xl">{t.projectName}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> {t.agency || "—"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" />
            <span className={t.daysToClose <= 5 ? "font-semibold text-destructive" : ""}>
              Closes{" "}
              {new Date(t.closingDateIso).toLocaleDateString("en-MY", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}{" "}
              ({t.daysToClose <= 0 ? "today" : `${t.daysToClose} days`})
            </span>
          </span>
        </div>

        {t.daysToClose <= 5 && (
          <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            This tender closes within {t.daysToClose <= 0 ? "hours" : `${t.daysToClose} days`}. Check the
            official portal for document availability before you commit to bidding.
          </div>
        )}

        <dl className="mt-6 divide-y divide-border rounded-lg border border-border bg-card">
          {rows
            .filter(([, v]) => v && String(v).trim())
            .map(([k, v]) => (
              <div key={k} className="grid grid-cols-[9.5rem_1fr] gap-3 px-4 py-2.5 text-sm">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="break-words font-medium">{v}</dd>
              </div>
            ))}
        </dl>

        {t.sourceUrl && (
          <a
            href={t.sourceUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="mt-5 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Verify on the official portal
          </a>
        )}

        <div className="mt-8 rounded-lg border border-border bg-primary/5 p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <FileText className="h-4 w-4" /> Turn this tender into a priced BOQ
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Upload the tender document and PERSIS produces the bill of quantities, scope of work and
            technical specifications, with every figure traced back to the source page.
          </p>
          <Link
            href="/register"
            className="mt-3 inline-block rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            Try PERSIS free
          </Link>
        </div>

        <p className="mt-6 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <Landmark className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            Listing compiled by PERSIS. PERSIS is not affiliated with or endorsed by CIDB, JKR or any
            government agency. Details are reproduced from the publisher&apos;s listing and may
            change — always confirm on the official portal before bidding.
          </span>
        </p>
      </div>
    </div>
  );
}
