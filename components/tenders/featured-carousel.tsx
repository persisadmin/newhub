/**
 * Featured-project carousel.
 *
 * Shows one tender at a time in a large, readable panel, sliding to the next.
 *
 * Design decisions that differ from a typical auto-rotating carousel:
 *
 *  - It does NOT auto-advance on load. Auto-rotation reliably means nobody
 *    reads past slide one, and this panel's whole job is to make a contractor
 *    read the details of a real tender. It advances only when asked.
 *  - There is a visible "Auto" toggle. Turning it on starts a 7-second
 *    rotation AND stops permanently the moment the user touches prev/next or
 *    hovers the panel — a rotation that fights the reader is worse than none.
 *  - The dots show a fill bar for the current slide's time remaining, so the
 *    motion is never a surprise.
 *  - prefers-reduced-motion disables auto-advance entirely.
 *  - Only the active slide is in the accessibility tree; the rest are hidden,
 *    so a screen reader hears one project, not twelve.
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, MapPin, CalendarClock, Building2 } from "lucide-react";

export interface FeaturedTender {
  noTender: string;
  projectName: string;
  agency: string;
  ministry?: string;
  kategori: string;
  kategoriPerolehan?: string;
  closingDateIso: string;
  daysToClose: number;
  hargaIndikatif?: string;
  gredCidb?: string;
  bidangPenuh?: string;
  jenisTender?: string;
  source: string;
  sourceUrl?: string;
}

const AUTOPLAY_MS = 7000;

function rm(v?: string): string {
  if (!v) return "";
  // Already formatted by the portal ("RM 4,299,700.00"); leave it alone.
  return v.toUpperCase().startsWith("RM") ? v : `RM ${v}`;
}

export function FeaturedCarousel({ items }: { items: FeaturedTender[] }) {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(false);
  const [pct, setPct] = useState(0);
  const touched = useRef(false);

  const count = items.length;

  const go = useCallback(
    (dir: 1 | -1) => {
      if (!count) return;
      touched.current = true;
      setAuto(false);
      setIndex((i) => (i + dir + count) % count);
      setPct(0);
    },
    [count]
  );

  // Auto-advance, if the user turned it on and has not taken over.
  useEffect(() => {
    if (!auto || !count) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setAuto(false);
      return;
    }

    const started = Date.now();
    const tick = setInterval(() => {
      setPct(Math.min(100, ((Date.now() - started) / AUTOPLAY_MS) * 100));
    }, 100);
    const advance = setTimeout(() => {
      setIndex((i) => (i + 1) % count);
      setPct(0);
    }, AUTOPLAY_MS);

    return () => {
      clearInterval(tick);
      clearTimeout(advance);
    };
  }, [auto, count, index]);

  if (!count) return null;
  const t = items[index];

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured project opportunities"
      className="relative overflow-hidden rounded-lg border border-border bg-card"
      onMouseEnter={() => touched.current && setAuto(false)}
    >
      {/* header row */}
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
            Featured
          </span>
          <span className="text-xs text-muted-foreground">
            {index + 1} of {count}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            touched.current = true;
            setAuto((a) => !a);
            setPct(0);
          }}
          aria-pressed={auto}
          className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
            auto ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          {auto ? "Auto on" : "Auto off"}
        </button>
      </div>

      {/* slide */}
      <div className="min-h-[9.5rem] px-4 py-4">
        <p className="text-base font-semibold leading-snug text-foreground sm:text-lg">
          {t.projectName}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-1">{t.agency || t.ministry || "—"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" />
            <span className={t.daysToClose <= 5 ? "font-semibold text-destructive" : ""}>
              {t.daysToClose === 0 ? "Closes today" : `${t.daysToClose} days left`}
              {" · "}
              {new Date(t.closingDateIso).toLocaleDateString("en-MY", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            {t.kategori || "—"}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {t.gredCidb && <Chip label={`Gred ${t.gredCidb}`} />}
          {t.jenisTender && <Chip label={t.jenisTender} />}
          {t.bidangPenuh && <Chip label={t.bidangPenuh} mono />}
          {t.hargaIndikatif && <Chip label={rm(t.hargaIndikatif)} strong />}
        </div>
      </div>

      {/* controls */}
      <div className="flex items-center justify-between border-t border-border px-4 py-2">
        <div className="flex items-center gap-1" role="tablist" aria-label="Choose a featured project">
          {items.map((it, i) => (
            <button
              key={it.noTender}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Project ${i + 1}: ${it.projectName.slice(0, 60)}`}
              onClick={() => {
                touched.current = true;
                setAuto(false);
                setIndex(i);
                setPct(0);
              }}
              className={`h-1.5 rounded-full transition-all ${
                i === index ? "w-6 bg-primary" : "w-1.5 bg-border hover:bg-muted-foreground/40"
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-1">
          <Link
            href={`/tenders/${encodeURIComponent(t.source)}/${encodeURIComponent(t.noTender)}`}
            className="mr-1 inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary hover:underline"
          >
            Details <ArrowRight className="h-3 w-3" />
          </Link>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous project"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next project"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* time-remaining bar, only while auto is on */}
      {auto && (
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-border">
          <div className="h-full bg-primary transition-[width] duration-100" style={{ width: `${pct}%` }} />
        </div>
      )}
    </section>
  );
}

function Chip({ label, mono, strong }: { label: string; mono?: boolean; strong?: boolean }) {
  return (
    <span
      className={`rounded border px-1.5 py-0.5 text-[10px] ${
        strong
          ? "border-emerald-500/30 bg-emerald-500/10 font-semibold text-emerald-600"
          : "border-border bg-muted/50 text-muted-foreground"
      } ${mono ? "font-mono" : ""}`}
    >
      {label}
    </span>
  );
}
