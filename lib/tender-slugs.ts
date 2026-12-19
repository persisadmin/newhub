/**
 * Public URL slugs for tender sources.
 *
 * `TenderRecord.source` holds the upstream portal's own name, which the site
 * does not display. URLs use a neutral alias instead, and `sourceFromSlug` maps
 * it back for the database lookup. Unknown/legacy values are passed through
 * unchanged so previously shared links continue to resolve.
 */
const SOURCE_SLUGS: Record<string, string> = {
  JKR: "kerja-raya",
  MyProcurement: "perolehan",
};

const SLUG_SOURCES: Record<string, string> = Object.fromEntries(
  Object.entries(SOURCE_SLUGS).map(([src, slug]) => [slug, src]),
);

export function sourceToSlug(source: string): string {
  return SOURCE_SLUGS[source] ?? "lain";
}

export function sourceFromSlug(slug: string): string {
  return SLUG_SOURCES[slug] ?? slug;
}

export function tenderHref(t: { source: string; noTender: string }): string {
  return `/tenders/${sourceToSlug(t.source)}/${encodeURIComponent(t.noTender)}`;
}

/**
 * Where "Verify on the official portal" sends people: the government tender
 * listing we publish from. One constant, so the destination is changed in a
 * single place rather than in every stored record's `source_url`.
 */
export const VERIFY_URL = "https://www.kkr.gov.my/ms/senarai-tender-sebutharga";
