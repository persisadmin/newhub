/**
 * The standalone "access" landing page, exposed as a registry variant.
 *
 * The page is a self-contained HTML file kept at /access/landing.html: it ships
 * its own Tailwind build, fonts, header, nav, footer and script. Rebuilding that
 * markup as JSX would fork the file and guarantee drift, so it is embedded.
 *
 * Deliberately NOT wrapped in LandingShell: the template already carries its own
 * header and footer, and the shell would stack a second top menu above it. The
 * iframe is given the whole viewport so the template's own chrome is the only
 * chrome on screen.
 */
export default function AccessHtmlLanding() {
  return (
    <iframe
      src="/access/landing.html"
      title="PERSIS — Templat halaman pendaftaran"
      className="block h-[100dvh] w-full border-0"
      loading="eager"
    />
  );
}
