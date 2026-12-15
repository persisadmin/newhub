import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui";
import { getGuideCopy, type GuideCopy } from "@/lib/guide-content";

/**
 * The step-by-step user guide.
 *
 * Bilingual: the language is read from ?lang=ms and falls back to English.
 * Both languages are served from the same route so the URL is stable and
 * shareable, and so the two versions cannot drift apart — they share one
 * content module.
 */
export default async function StepByStepPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const { lang } = await searchParams;
  const c: GuideCopy = getGuideCopy(lang);
  const ms = c.language === "ms";

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4">
          <Link href="/" className="text-xl font-bold tracking-tight">
            PERSIS<span className="text-primary">.</span>
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link href={c.otherLanguageHref}>
              <Button variant="ghost" size="sm">
                {c.otherLanguageName}
              </Button>
            </Link>
            <Link href="/login">
              <Button variant="ghost" size="sm">
                {ms ? "Log Masuk" : "Log in"}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-12 sm:py-16">
        {/* Title block */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{c.pageTitle}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {ms ? "Kemas kini terakhir" : "Last updated"}: {c.updated}
            </p>
          </div>
          <Link
            href="/help"
            className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            {ms ? "Soalan Lazim" : "FAQ"}
          </Link>
        </div>

        <p className="mt-6 max-w-3xl text-base leading-7 text-muted-foreground">{c.intro}</p>

        {/* Table of contents */}
        <nav className="mt-10 rounded-xl border border-border bg-card p-5" aria-label={ms ? "Kandungan" : "Contents"}>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {ms ? "Kandungan" : "On this page"}
          </p>
          <ol className="mt-3 grid gap-2 sm:grid-cols-2">
            {c.sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="flex gap-2 text-sm text-foreground hover:text-primary hover:underline underline-offset-4"
                >
                  <span className="font-mono text-xs text-muted-foreground">{s.kicker.replace(/^\D+/, "")}</span>
                  <span>{s.title}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {/* Sections */}
        <div className="mt-14 space-y-16">
          {c.sections.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-20">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                {s.kicker}
              </p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{s.title}</h2>
              <p className="mt-3 max-w-3xl leading-7 text-muted-foreground">{s.intro}</p>

              <ol className="mt-8 space-y-8">
                {s.steps.map((step) => (
                  <li key={step.n} className="grid gap-3 sm:grid-cols-[2.25rem_1fr] sm:gap-4">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 font-mono text-sm font-bold text-primary"
                      aria-hidden="true"
                    >
                      {step.n}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold tracking-tight">{step.title}</h3>
                      <p className="mt-2 leading-7 text-muted-foreground">{step.body}</p>
                      {step.bullets && step.bullets.length > 0 && (
                        <ul className="mt-3 space-y-1.5">
                          {step.bullets.map((b) => (
                            <li key={b} className="flex gap-2.5 text-sm leading-6 text-muted-foreground">
                              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-border" aria-hidden="true" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              {s.image && (
                <figure className="mt-8">
                  <div className="overflow-hidden rounded-xl border border-border bg-muted">
                    {/* A real screenshot of the app. next/image with a fixed
                        aspect keeps the layout stable while it loads. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={s.image.src}
                      alt={s.image.alt}
                      width={1440}
                      height={1000}
                      loading="lazy"
                      decoding="async"
                      className="block w-full"
                    />
                  </div>
                  <figcaption className="mt-2 text-xs leading-5 text-muted-foreground">
                    {s.image.caption}
                  </figcaption>
                </figure>
              )}

              {s.callout && (
                <aside
                  className={
                    s.callout.tone === "warn"
                      ? "mt-8 rounded-xl border border-amber-300/60 bg-amber-50/60 p-5 dark:border-amber-500/30 dark:bg-amber-950/20"
                      : "mt-8 rounded-xl border border-primary/25 bg-primary/5 p-5"
                  }
                >
                  <p
                    className={
                      s.callout.tone === "warn"
                        ? "text-sm font-semibold text-amber-900 dark:text-amber-200"
                        : "text-sm font-semibold text-foreground"
                    }
                  >
                    {s.callout.title}
                  </p>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{s.callout.body}</p>
                </aside>
              )}
            </section>
          ))}
        </div>

        {/* Disclaimer */}
        <section className="mt-16 rounded-xl border-2 border-border bg-card p-6">
          <h2 className="text-lg font-semibold tracking-tight">{c.disclaimerTitle}</h2>
          <p className="mt-3 text-sm leading-7 text-muted-foreground">{c.disclaimerBody}</p>
          <Link
            href="/disclaimer"
            className="mt-4 inline-block text-sm font-medium text-primary hover:underline underline-offset-4"
          >
            {ms ? "Baca penafian penuh" : "Read the full disclaimer"}
          </Link>
        </section>

        {/* Contact */}
        <section className="mt-8 rounded-xl border border-border bg-card p-6">
          <h2 className="text-lg font-semibold tracking-tight">{c.contactTitle}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{c.contactBody}</p>
          <a
            href="mailto:hub@persis.my"
            className="mt-3 inline-block text-sm font-medium text-primary hover:underline underline-offset-4"
          >
            hub@persis.my
          </a>
        </section>

        {/* Next step */}
        <div className="mt-10 rounded-xl bg-primary p-6 text-center">
          <p className="text-sm font-medium text-primary-foreground/90">
            {ms ? "Sedia untuk mula?" : "Ready to start?"}
          </p>
          <p className="mt-1 text-lg font-semibold text-primary-foreground">
            {ms
              ? "Daftar dan proses tender pertama anda — satu projek percuma."
              : "Register and process your first tender — one free project."}
          </p>
          <Link href="/register" className="mt-4 inline-block">
            <Button variant="secondary">{ms ? "Daftar Percuma" : "Register Free"}</Button>
          </Link>
        </div>
      </main>

      <footer className="border-t border-border py-10">
        <div className="mx-auto flex max-w-4xl flex-col items-center justify-between gap-4 px-4 text-sm text-muted-foreground sm:flex-row">
          <span>© {new Date().getFullYear()} PERSIS NEXUS SERVICES (202603129636).</span>
          <div className="flex gap-6">
            <Link href="/about" className="hover:text-foreground">About</Link>
            <Link href="/help" className="hover:text-foreground">Help</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/disclaimer" className="hover:text-foreground">Disclaimer</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
