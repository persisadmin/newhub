/**
 * The closing-soon ticker.
 *
 * A single line scrolling right-to-left across the top of the listing page.
 *
 * Deliberate constraints, because a marquee done carelessly is a nuisance:
 *
 *  - It SITS ABOVE THE PAGE, not over the navigation, so it never covers a
 *    control the user needs.
 *  - It PAUSES on hover and on keyboard focus, so a reader can stop and read a
 *    tender they spotted. WCAG 2.2.2 asks for exactly this: a mechanism to
 *    pause moving content.
 *  - It honours prefers-reduced-motion. Users who set that get a static line
 *    with no animation at all rather than a slower one.
 *  - It MOVES AT A READABLE SPEED, not a fixed duration. The animation time is
 *    derived from the track's measured width, so the pixel speed is constant
 *    no matter how many tenders are in the list or how long their titles are.
 *    A hard-coded duration looks fine with three short items and turns into a
 *    blur with twenty long ones, because the same 60s has to cover a much
 *    longer distance.
 *  - The animation is CSS-only and duplicated once, so the loop is seamless
 *    without JavaScript or layout thrash.
 *  - The whole strip is aria-hidden: it repeats what the page already lists,
 *    and a screen reader announcing a scrolling list of headlines is noise.
 */
"use client";

import Link from "next/link";
import { Pause } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * How fast the text is allowed to move, in pixels per second.
 *
 * ~40px/s is roughly 6 characters per second at this font size — brisk
 * scanning of a headline, slow enough to actually read a tender name as it
 * passes. The previous fixed 60s animation ran at ~300px/s on a full list,
 * which is unreadable.
 */
const PIXELS_PER_SECOND = 40;

export interface TickerItem {
  ref: string;
  noTender: string;
  projectName: string;
  daysToClose: number;
  closingDateIso: string;
}

export function TenderTicker({ items }: { items: TickerItem[] }) {
  const [paused, setPaused] = useState(false);
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  // Measure the track, then set the animation time from its width so the
  // pixel speed stays constant. Without this the same fixed duration has to
  // cover a much longer distance once the list grows, and the text becomes
  // unreadable.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    const measure = () => {
      // The track holds two copies and animates translateX(-50%), so one
      // copy's width is half the track's.
      const oneCopy = el.scrollWidth / 2;
      if (!oneCopy) return;
      const seconds = oneCopy / PIXELS_PER_SECOND;
      setDurationSec((prev) => (prev && Math.abs(prev - seconds) < 0.5 ? prev : seconds));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // Web fonts and late layout can change the width after first paint.
    const t = setTimeout(measure, 400);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [items.length]);

  if (!items.length) return null;

  // Duplicated so the translate(-50%) loop has a second copy to slide into.
  const row = [...items, ...items];

  return (
    <div
      className="group relative overflow-hidden border-b border-border bg-primary/5"
      style={{
        maskImage:
          "linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%)",
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="flex items-center gap-3 py-2">
        <span className="ml-3 flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary-foreground">
          Closing soon
        </span>

        {/* The moving track. aria-hidden: the listing below is the accessible copy. */}
        <div
          ref={trackRef}
          aria-hidden="true"
          className={`tender-ticker-track flex shrink-0 items-center whitespace-nowrap ${
            paused ? "tender-ticker-paused" : ""
          }`}
          style={durationSec ? { animationDuration: `${durationSec}s` } : undefined}
        >
          {row.map((t, i) => (
            <span key={`${t.noTender}-${i}`} className="mr-8 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{t.projectName}</span>
              <span className="mx-1.5 opacity-40">·</span>
              <span
                className={
                  t.daysToClose <= 5 ? "font-semibold text-destructive" : "font-medium"
                }
              >
                {t.daysToClose === 0 ? "closes today" : `${t.daysToClose}d left`}
              </span>
              <span className="mx-1.5 opacity-40">·</span>
              <span className="font-mono text-[11px]">{t.noTender}</span>
            </span>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? "Resume the closing-soon ticker" : "Pause the closing-soon ticker"}
          className="mr-3 shrink-0 rounded p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pause className="h-3 w-3" fill={paused ? "currentColor" : "none"} />
        </button>
      </div>

      <style jsx>{`
        .tender-ticker-track {
          /* animation-duration is set inline from the measured track width, so
             the pixel speed is constant. The fallback here only applies for
             the frame before measurement lands. */
          animation: tender-ticker 60s linear infinite;
        }
        .tender-ticker-paused {
          animation-play-state: paused;
        }
        @keyframes tender-ticker {
          from {
            transform: translateX(0);
          }
          to {
            transform: translateX(-50%);
          }
        }
        /* Respect the OS setting: no motion at all, just the first few items
           sitting still. The listing is the real content anyway. */
        @media (prefers-reduced-motion: reduce) {
          .tender-ticker-track {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
