import { LandingShell } from "../shell";

/**
 * The standalone "access" landing page, wrapped so it can live in the variant
 * registry alongside the React variants.
 *
 * The page is a self-contained HTML file (its own Tailwind build, fonts, script
 * and i18n toggle) kept at /access/landing.html. Re-implementing 76 kB of that
 * markup as JSX would fork the file and guarantee drift, so the wrapper embeds
 * it instead.
 *
 * It is given the full viewport height because inside an iframe it is the only
 * thing on screen; the shell still supplies the promo banner and footer, so the
 * credential and legal details stay owned in one place.
 */
export default function AccessHtmlLanding() {
  return (
    <LandingShell
      variant="access-html"
      locale="ms"
      nav={[
        { href: "#cara-kerja", label: "Cara kerja" },
        { href: "#manfaat", label: "Manfaat" },
        { href: "#harga", label: "Harga" },
        { href: "#soalan-lazim", label: "Soalan Lazim" },
      ]}
    >
      <div className="mx-auto w-full max-w-[1400px]">
        <iframe
          src="/access/landing.html"
          title="PERSIS — halaman pendaftaran (templat HTML)"
          className="h-[calc(100dvh-4rem)] min-h-[720px] w-full border-0"
          loading="eager"
        />
      </div>
    </LandingShell>
  );
}
