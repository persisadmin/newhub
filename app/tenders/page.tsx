import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { TenderTicker } from "@/components/tenders/tender-ticker";
import { FeaturedCarousel } from "@/components/tenders/featured-carousel";
import {
  listTenders,
  tenderFacets,
  trendingTenders,
  tenderStats,
  type TenderRecord,
} from "@/lib/services/tenders";

/**
 * Public tender listing — /tenders
 *
 * Open to anyone, no login. This is the page the contractor emails point at:
 * it has to be useful before it asks for anything, so nothing here is gated.
 *
 * Rendered per request (force-dynamic) so the closing-date filter uses today's
 * date and never serves yesterday's expired rows from a cache.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Open Tender Opportunities — PERSIS",
  description:
    "Live Malaysian government tender and project opportunities from JKR and MyProcurement, updated daily. Search by agency, project or tender number.",
};

interface PageProps {
  searchParams: Promise<{
    q?: string;
    kategori?: string;
    gred?: string;
    sort?: string;
    page?: string;
  }>;
}

const KATEGORI_LABEL: Record<string, string> = {
  Kerja: "Kerja (works)",
  Bekalan: "Bekalan (supplies)",
  Perkhidmatan: "Perkhidmatan (services)",
  "Perkhidmatan Perunding": "Consultancy",
  "Perkhidmatan Bukan Perunding": "Non-consultancy services",
};

function daysLabel(d: number): string {
  if (d <= 0) return "Closes today";
  if (d === 1) return "1 day left";
  return `${d} days left`;
}

function tenderHref(t: TenderRecord): string {
  return `/tenders/${encodeURIComponent(t.source)}/${encodeURIComponent(t.noTender)}`;
}

export default async function TendersPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const kategori = (sp.kategori ?? "").trim();
  const gred = (sp.gred ?? "").trim();
  const sort = sp.sort === "value" ? "value" : "closing";
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);

  // The DB may be empty on a fresh deploy; every query degrades to empty rather
  // than throwing, so the page always renders.
  const [result, facets, trending, stats] = await Promise.all([
    listTenders({ q, kategori, gred, sort, page, perPage: 20 }).catch(() => ({
      tenders: [] as TenderRecord[],
      total: 0,
      page: 1,
      perPage: 20,
      totalPages: 1,
    })),
    tenderFacets().catch(() => []),
    trendingTenders(12).catch(() => []),
    tenderStats().catch(() => ({ total: 0, closingSoon: 0, lastImport: null })),
  ]);

  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const base = { q, kategori, gred, sort, page, ...over };
    for (const [k, v] of Object.entries(base)) {
      if (v !== undefined && v !== "" && !(k === "page" && v === 1) && !(k === "sort" && v === "closing")) {
        p.set(k, String(v));
      }
    }
    const s = p.toString();
    return s ? `/tenders?${s}` : "/tenders";
  };

  return (
    <div className="min-h-screen bg-background">
      <TenderTicker
        items={trending.map((t) => ({
          ref: t.source + t.noTender,
          noTender: t.noTender,
          projectName: t.projectName,
          daysToClose: t.daysToClose,
          closingDateIso: t.closingDateIso,
        }))}
      />

      <div className="mx-auto max-w-6xl px-4 py-8">
        {/* masthead */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Open tender opportunities
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
              Live Malaysian government tenders from JKR and MyProcurement, closing in the next
              few weeks. Updated daily. Free to browse.
            </p>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <p>
              <span className="text-lg font-bold text-foreground">{stats.total.toLocaleString()}</span>{" "}
              open
            </p>
            {stats.closingSoon > 0 && (
              <p className="text-destructive">{stats.closingSoon} closing within 7 days</p>
            )}
          </div>
        </div>

        {/* featured carousel */}
        {trending.length > 0 && (
          <div className="mt-6">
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
                source: t.source,
                sourceUrl: t.sourceUrl,
              }))}
            />
          </div>
        )}

        {/* search */}
        <form action="/tenders" method="get" className="mt-6" role="search">
          {kategori && <input type="hidden" name="kategori" value={kategori} />}
          {gred && <input type="hidden" name="gred" value={gred} />}
          {sort !== "closing" && <input type="hidden" name="sort" value={sort} />}
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search project, agency, or tender number…"
              aria-label="Search tenders"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <button
              type="submit"
              className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              Search
            </button>
          </div>
        </form>

        {/* filters */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <FilterChip href={qs({ kategori: undefined, page: 1 })} active={!kategori}>
            All {facets.reduce((a, f) => a + f.count, 0) || ""}
          </FilterChip>
          {facets.map((f) => (
            <FilterChip
              key={f.kategori}
              href={qs({ kategori: f.kategori, page: 1 })}
              active={kategori === f.kategori}
            >
              {KATEGORI_LABEL[f.kategori] ?? f.kategori} ({f.count})
            </FilterChip>
          ))}
          <span className="mx-1 h-4 w-px bg-border" />
          {["G1", "G2", "G3", "G4", "G5", "G6", "G7"].map((g) => (
            <FilterChip
              key={g}
              href={qs({ gred: gred === g ? undefined : g, page: 1 })}
              active={gred === g}
              small
            >
              {g}
            </FilterChip>
          ))}
          <span className="mx-1 h-4 w-px bg-border" />
          <FilterChip href={qs({ sort: sort === "value" ? undefined : "value", page: 1 })} active={sort === "value"} small>
            Highest value
          </FilterChip>
        </div>

        {/* results */}
        <div className="mt-5">
          <p className="mb-2 text-xs text-muted-foreground">
            {result.total === 0
              ? "No tenders match that search."
              : `${result.total.toLocaleString()} tender${result.total === 1 ? "" : "s"}` +
                (q ? ` matching “${q}”` : "") +
                ` · page ${result.page} of ${result.totalPages}`}
          </p>

          {result.tenders.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-8 text-center">
              <p className="text-sm font-medium">Nothing matches yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try a broader search, or clear the filters.
              </p>
              <Link href="/tenders" className="mt-3 inline-block text-xs font-medium text-primary hover:underline">
                Clear all filters
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {result.tenders.map((t) => (
                <li key={`${t.source}-${t.noTender}`}>
                  <Link
                    href={tenderHref(t)}
                    className="block px-4 py-3 transition hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="max-w-3xl text-sm font-semibold leading-snug">{t.projectName}</p>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          t.daysToClose <= 5
                            ? "bg-destructive/10 text-destructive"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {daysLabel(t.daysToClose)}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="line-clamp-1">{t.agency || t.ministry || "—"}</span>
                      <span className="opacity-40">·</span>
                      <span>{t.kategori || "—"}</span>
                      {t.gredCidb && (
                        <>
                          <span className="opacity-40">·</span>
                          <span className="font-medium text-foreground">Gred {t.gredCidb}</span>
                        </>
                      )}
                      <span className="opacity-40">·</span>
                      <span className="font-mono text-[11px]">{t.noTender}</span>
                      {t.hargaIndikatif && (
                        <>
                          <span className="opacity-40">·</span>
                          <span className="font-medium text-emerald-600">{t.hargaIndikatif}</span>
                        </>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {/* pagination */}
          {result.totalPages > 1 && (
            <nav className="mt-4 flex items-center justify-center gap-2" aria-label="Pagination">
              {result.page > 1 && (
                <Link
                  href={qs({ page: result.page - 1 })}
                  className="rounded border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  Previous
                </Link>
              )}
              <span className="text-xs text-muted-foreground">
                {result.page} / {result.totalPages}
              </span>
              {result.page < result.totalPages && (
                <Link
                  href={qs({ page: result.page + 1 })}
                  className="rounded border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  Next
                </Link>
              )}
            </nav>
          )}
        </div>

        {/* conversion strip */}
        <div className="mt-10 rounded-lg border border-border bg-primary/5 p-5">
          <h2 className="text-sm font-semibold">Found a tender worth bidding?</h2>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            PERSIS turns the tender document into a priced bill of quantities, scope of work and
            technical specifications — audit-trailed, in minutes instead of days.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/register"
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              Try PERSIS free
            </Link>
            <Link
              href="/about"
              className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
            >
              How it works
            </Link>
          </div>
        </div>

        <p className="mt-6 text-[11px] leading-relaxed text-muted-foreground">
          Source: JKR (Kementerian Kerja Raya) and MyProcurement (Kementerian Kewangan Malaysia).
          PERSIS is not affiliated with, endorsed by, or acting on behalf of CIDB, JKR or any
          government agency. Always verify details on the official portal before bidding. Last
          refreshed{" "}
          {stats.lastImport
            ? new Date(stats.lastImport).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" })
            : "—"}
          .
        </p>
      </div>
    </div>
  );
}

function FilterChip({
  href,
  active,
  small,
  children,
}: {
  href: string;
  active?: boolean;
  small?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`rounded-full border transition ${
        small ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"
      } ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:bg-muted"
      }`}
    >
      {children}
    </Link>
  );
}
