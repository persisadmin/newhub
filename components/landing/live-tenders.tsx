import Link from "next/link";
import { ArrowRight, CalendarClock, TrendingUp } from "lucide-react";
import { TenderTicker } from "@/components/tenders/tender-ticker";
import { FeaturedCarousel } from "@/components/tenders/featured-carousel";
import { trendingTenders, tenderStats } from "@/lib/services/tenders";
import { tenderHref } from "@/lib/tender-slugs";

/**
 * Live tender section for the landing page.
 *
 * Server-rendered: the data is fetched here, on the server, and handed to the
 * two client components. That keeps the landing page's own bundle small and
 * means a crawler or a no-JS visitor still sees the tenders in the HTML.
 *
 * It fails soft. If the database is unreachable or empty, the section renders
 * nothing rather than breaking the marketing page — a landing page must never
 * be taken down by a data dependency.
 */
export async function LiveTenders() {
  const [trending, stats] = await Promise.all([
    trendingTenders(10).catch(() => []),
    tenderStats().catch(() => ({ total: 0, closingSoon: 0, lastImport: null })),
  ]);

  if (!trending.length) return null;

  return (
    <section aria-labelledby="live-tenders" className="border-y border-border bg-card/40">
      <TenderTicker
        items={trending.map((t) => ({
          ref: t.source + t.noTender,
          noTender: t.noTender,
          projectName: t.projectName,
          daysToClose: t.daysToClose,
          closingDateIso: t.closingDateIso,
        }))}
      />

      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="live-tenders" className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
              <TrendingUp className="h-5 w-5 text-primary" />
              Live tender opportunities
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
              {stats.total.toLocaleString()} government tenders open right now.
              Free to browse — no account needed.
            </p>
          </div>
          <Link
            href="/tenders"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-semibold transition hover:bg-muted"
          >
            Browse all {stats.total.toLocaleString()}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-5">
          <FeaturedCarousel
            items={trending.map((t) => ({
              noTender: t.noTender,
              projectName: t.projectName,
              agency: t.agency,
              ministry: t.ministry,
              kategori: t.kategori,
              kategoriPerolehan: t.kategoriPerolehan,
              closingDateIso: t.closingDateIso,
              daysToClose: t.daysToClose,
              hargaIndikatif: t.hargaIndikatif,
              gredCidb: t.gredCidb,
              bidangPenuh: t.bidangPenuh,
              jenisTender: t.jenisTender,
              href: tenderHref(t),
              sourceUrl: t.sourceUrl,
            }))}
          />
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CalendarClock className="h-3 w-3" />
          {stats.closingSoon > 0 && (
            <span className="font-medium text-destructive">
              {stats.closingSoon} closing within 7 days ·
            </span>
          )}
          <span>
            Source data is compiled by PERSIS. PERSIS is not affiliated with or endorsed by any
            government agency.
          </span>
        </p>
      </div>
    </section>
  );
}
