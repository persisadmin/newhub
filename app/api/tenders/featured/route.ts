import { NextResponse } from "next/server";
import { trendingTenders, tenderStats } from "@/lib/services/tenders";
import { tenderHref } from "@/lib/tender-slugs";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenders/featured — the small payload the landing page needs.
 *
 * Public and read-only. Used by the client-side landing variants (video-hero),
 * which cannot render a server component. Deliberately tiny: ten tenders plus
 * two counts, not the whole listing.
 *
 * Cached for a minute at the edge — the ticker does not need to be fresher than
 * that, and a landing page is high-traffic.
 */
export async function GET() {
  try {
    const [trending, stats] = await Promise.all([trendingTenders(10), tenderStats()]);
    return NextResponse.json(
      {
        ok: true,
        data: {
          total: stats.total,
          closingSoon: stats.closingSoon,
          tenders: trending.map((t) => ({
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
            href: tenderHref(t),
          })),
        },
      },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
    );
  } catch {
    // The landing page must never fail because the tender data is unavailable.
    return NextResponse.json({ ok: true, data: { total: 0, closingSoon: 0, tenders: [] } });
  }
}
