/**
 * Cinematic landing variant — full-bleed looping video behind a dark scrim.
 *
 * Modelled on the serverasai.com hero: the video is a background texture, not
 * content, so it must be silent, muted, looping, and darkened enough that white
 * type reads over any frame of it. The <video> is `autoplay muted playsinline`
 * because browsers block unmuted autoplay; without all three the poster frame
 * just sits there.
 *
 * Accessibility and performance:
 *   - prefers-reduced-motion stops the video and shows the poster instead, so a
 *     looping background does not trigger motion sickness.
 *   - The clip is only fetched after the page is interactive (`preload="none"`
 *     plus an effect), so it never competes with the LCP text for bandwidth.
 *   - On a phone the clip is skipped entirely and the poster is used: a 1080p
 *     loop is a lot of bytes on mobile data for an ambience layer.
 *
 * The video path is /video/persis-loop.mp4 and the poster is
 * /video/persis-loop-poster.jpg. Drop the files in public/video/ and the hero
 * comes alive; without them the poster colour and scrim still make a valid
 * hero, so the page never looks broken.
 */
"use client";

import { useEffect, useRef, useState } from "react";

const VIDEO_SRC = "/video/persis-loop.mp4";
const POSTER_SRC = "/video/persis-loop-poster.jpg";

const NAV = [
  { label: "Cara Kerja", href: "#cara-kerja" },
  { label: "Kegunaan", href: "#kegunaan" },
  { label: "Harga", href: "#harga" },
  { label: "Soalan Lazim", href: "#soalan-lazim" },
];

const STEPS = [
  {
    n: "01",
    title: "Muat Naik Dokumen Tender",
    body: "Fail PDF tulen dimuat naik. PERSIS membaca seluruh dokumen — bukan beberapa halaman pertama sahaja — dan mengenal pasti senarai kuantiti walaupun ia tersorok di halaman ketiga puluh.",
  },
  {
    n: "02",
    title: "Semak & Susun Maklumat",
    body: "Senarai kuantiti keluar tersusun: item, keterangan, unit, kuantiti. Setiap harga yang datang daripada anggaran ditanda, bukan disorok. Anda yang menentukan margin.",
  },
  {
    n: "03",
    title: "Sediakan Dokumen Serahan",
    body: "BOQ, skop kerja bertulis dan senarai semak teknikal dijana dalam satu petang — bukan tiga hari menaip semula.",
  },
];

const PORTALS = [
  { name: "PROLINTAS", href: "https://www.prolintas.com.my/latest-tender-listings/" },
  { name: "KKR", href: "https://www.kkr.gov.my/ms/senarai-tender-sebutharga" },
  { name: "ePerolehan", href: "https://www.eperolehan.gov.my/en/web/mobile/quotation-tender-notice" },
  { name: "MyProcurement", href: "https://myprocurement.treasury.gov.my/advertisements/tender" },
  { name: "JDN", href: "https://www.jdn.gov.my/senarai-notis-tender-sebut-harga/" },
];

const FAQ = [
  {
    q: "Adakah PERSIS menandatangani tender untuk saya?",
    a: "Tidak. PERSIS menyediakan kerangka dan nombor. Borang, akuan, tandatangan dan tanggungjawab komersial kekal pada anda. Setiap hasil mesti disemak sebelum dihantar.",
  },
  {
    q: "Adakah terdapat had saiz dokumen?",
    a: "Tiada had untuk pemprosesan berbayar. Kredit tender percuma hanya meliputi dokumen yang layak; dokumen lain dicaj daripada dompet, dan kos penuh dipaparkan sebelum anda mengesahkan.",
  },
  {
    q: "Dari mana datangnya harga yang PERSIS cadangkan?",
    a: "Daripada pustaka kadar kerja Malaysia yang diselenggara, dipadankan dengan item dalam tender anda. Bila tiada padanan, item ditanda untuk semakan — PERSIS tidak mencipta harga.",
  },
  {
    q: "Perlukah saya bayar langganan?",
    a: "Tidak. Akaun bermula pada 0 kredit, setiap pendaftaran baharu menerima satu kredit tender percuma, dan tiada tarikh luput.",
  },
];

export default function VideoHeroLanding() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.matchMedia("(max-width: 767px)").matches;
    if (reduce || small) return;      // poster only
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const v = videoRef.current;
    if (!v) return;
    // A rejected play() is normal here (battery saver, autoplay policy). The
    // poster underneath is the fallback, so swallow it rather than surfacing
    // an error the visitor cannot act on.
    v.play().catch(() => undefined);
  }, [ready]);

  return (
    <div className="min-h-screen bg-white font-sans text-[#131922] antialiased">
      {/* ============================== HERO ============================== */}
      <section className="relative isolate overflow-hidden">
        {/* Background: poster colour, poster image, then the looping clip. */}
        <div className="absolute inset-0 -z-10 bg-[#0B1220]">
          <div
            className="absolute inset-0 bg-cover bg-center opacity-70"
            style={{ backgroundImage: `url(${POSTER_SRC})` }}
            aria-hidden="true"
          />
          {ready && (
            <video
              ref={videoRef}
              className="absolute inset-0 h-full w-full object-cover"
              src={VIDEO_SRC}
              poster={POSTER_SRC}
              autoPlay
              muted
              loop
              playsInline
              preload="none"
              aria-hidden="true"
            />
          )}
          {/* Scrim: two stops so the headline side is darkest and the video
              still reads on the right. Without this, white type fails on any
              bright frame of the loop. */}
          <div
            className="absolute inset-0 bg-gradient-to-r from-[#05080F]/92 via-[#05080F]/72 to-[#05080F]/35"
            aria-hidden="true"
          />
          <div
            className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#05080F] to-transparent"
            aria-hidden="true"
          />
        </div>

        {/* Nav */}
        <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-5 sm:px-6 lg:px-8">
          <a href="#" className="flex items-center gap-2.5" aria-label="PERSIS laman utama">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1570D1] text-[#F6F9FC]">
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M4 7h16M4 12h10M4 17h16" strokeLinecap="square" />
                <circle cx="18" cy="12" r="2.2" fill="#F6F9FC" stroke="none" />
              </svg>
            </span>
            <span className="text-lg font-bold tracking-tight text-white">PERSIS</span>
          </a>

          <nav className="hidden items-center gap-7 text-sm font-medium text-white/70 md:flex" aria-label="Navigasi utama">
            {NAV.map((i) => (
              <a key={i.href} href={i.href} className="transition-colors hover:text-white">
                {i.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <a
              href="/login"
              className="hidden rounded-lg px-3.5 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white sm:inline-flex"
            >
              Log Masuk
            </a>
            <a
              href="/register"
              className="inline-flex items-center rounded-lg bg-[#1570D1] px-4 py-2 text-sm font-medium text-[#F6F9FC] transition-colors hover:bg-[#115EB0]"
            >
              Daftar Percuma
            </a>
          </div>
        </header>

        {/* Hero copy */}
        <div className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-24 pt-16 sm:px-6 sm:pb-32 sm:pt-24 lg:px-8 lg:pb-40 lg:pt-28">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-white/80 backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0FA05C]" aria-hidden="true" />
              Perisian sokongan keputusan untuk kontraktor Malaysia
            </span>

            <h1 className="mt-6 text-4xl font-bold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Semakan tender lebih pantas.
              <span className="block bg-gradient-to-r from-[#7FB6F5] via-[#A8CCF7] to-[#DFEBFB] bg-clip-text text-transparent">
                BOQ lebih teratur.
              </span>
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg">
              PERSIS membaca dokumen tender anda, menyusun Senarai Kuantiti, memadankan
              harga dengan pustaka kadar Malaysia, dan menyediakan dokumen serahan.
              Anda kekal menyemak setiap nombor dan membuat keputusan komersial muktamad.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <a
                href="/register"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1570D1] px-5 py-3 text-sm font-medium text-[#F6F9FC] transition-colors hover:bg-[#115EB0]"
              >
                Daftar &amp; Guna Tender Percuma
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path fillRule="evenodd" d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z" clipRule="evenodd" />
                </svg>
              </a>
              <a
                href="#cara-kerja"
                className="inline-flex items-center justify-center rounded-lg border border-white/20 bg-white/10 px-5 py-3 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-white/15"
              >
                Lihat Cara Ia Berfungsi
              </a>
            </div>

            <p className="mt-6 font-mono text-[11px] uppercase tracking-wider text-white/45">
              Tiada langganan &bull; Satu kredit tender percuma &bull; Tiada tarikh luput
            </p>
          </div>
        </div>
      </section>

      {/* ============================== PORTALS ============================== */}
      <section className="border-b border-[#DADEE5] bg-white py-10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#5D646F]">
            Sumber tender yang dibaca
          </p>
          <ul className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-4">
            {PORTALS.map((p) => (
              <li key={p.name}>
                <a
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium text-[#252E3D] underline-offset-4 hover:text-[#1570D1] hover:underline"
                >
                  {p.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ============================== STEPS ============================== */}
      <section id="cara-kerja" className="bg-[#F1F3F7] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
            Tiga langkah, dari PDF ke serahan.
          </h2>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-[#5D646F]">
            Kerja yang membosankan diambil alih. Kerja yang memerlukan pertimbangan kekal pada anda.
          </p>

          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {STEPS.map((s) => (
              <article key={s.n} className="rounded-[10px] border border-[#DADEE5] bg-white p-6 shadow-[0_1px_2px_rgba(19,25,34,0.04),0_4px_12px_-4px_rgba(19,25,34,0.06)]">
                <span className="font-mono text-xs font-semibold tracking-wider text-[#1570D1]">
                  LANGKAH {s.n}
                </span>
                <h3 className="mt-3 text-lg font-bold text-[#131922]">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#5D646F]">{s.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ============================== VALUE ============================== */}
      <section id="kegunaan" className="bg-white py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
                Apa yang berubah sebenarnya.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[#5D646F]">
                Bukan kerja anda hilang. Kerja buta yang hilang — mengira tangan sampai
                mata pedih, menyalin semula, membetulkan typo pada jam dua pagi.
              </p>
              <p className="mt-4 text-base leading-relaxed text-[#5D646F]">
                Masa yang tinggal itu anda guna untuk perkara yang menentukan menang atau
                kalah: faham tapak, faham risiko, dan letak harga yang betul.
              </p>
            </div>

            <div className="space-y-4">
              {[
                ["Seluruh dokumen dibaca", "Termasuk senarai kuantiti yang tersorok lewat dalam fail — yang selalu terlepas bila dibuat tangan."],
                ["Harga ditanda, bukan direka", "Item tanpa padanan diangkat bendera. Anggaran dilabel sebagai anggaran."],
                ["Serahan dijana", "BOQ, skop kerja dan senarai semak teknikal keluar dalam satu petang."],
              ].map(([t, d]) => (
                <div key={t} className="rounded-[10px] border border-[#DADEE5] bg-[#F1F3F7] p-5">
                  <h3 className="text-sm font-bold text-[#131922]">{t}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#5D646F]">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ============================== PRICING ============================== */}
      <section id="harga" className="border-y border-[#DADEE5] bg-[#F1F3F7] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
            Bayar ikut projek, bukan ikut bulan.
          </h2>

          <div className="mt-10 grid gap-6 md:grid-cols-2">
            <div className="rounded-[10px] border border-[#DADEE5] bg-white p-6">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#5D646F]">Pendaftaran baharu</p>
              <p className="mt-3 text-4xl font-bold tracking-tight text-[#131922]">Percuma</p>
              <p className="mt-2 text-sm leading-relaxed text-[#5D646F]">
                Satu kredit tender percuma bernilai 10 kredit. Tiada langganan, tiada tarikh luput.
              </p>
            </div>
            <div className="rounded-[10px] border border-[#1570D1] bg-white p-6">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1570D1]">Selepas itu</p>
              <p className="mt-3 text-4xl font-bold tracking-tight text-[#131922]">Ikut saiz projek</p>
              <p className="mt-2 text-sm leading-relaxed text-[#5D646F]">
                Caj bermula pada 10 kredit dan dibundarkan ke atas kepada 5 kredit penuh.
                Tiada had siling. Kos penuh dipaparkan sebelum anda mengesahkan.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================== FAQ ============================== */}
      <section id="soalan-lazim" className="bg-white py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
            Soalan lazim.
          </h2>
          <div className="mt-8 divide-y divide-[#DADEE5] border-y border-[#DADEE5]">
            {FAQ.map((f) => (
              <details key={f.q} className="group py-5">
                <summary className="flex cursor-pointer items-center justify-between gap-4 text-base font-semibold text-[#131922]">
                  {f.q}
                  <span className="shrink-0 font-mono text-lg text-[#1570D1] transition-transform group-open:rotate-45" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-[#5D646F]">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ============================== CLOSE ============================== */}
      <section className="relative isolate overflow-hidden bg-[#05080F] py-24">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Mula dengan satu tender.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-white/70">
            Daftar akaun PERSIS dan dapatkan satu tender percuma bernilai 10 kredit.
            Tiada langganan, tiada tarikh luput.
          </p>
          <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <a
              href="/register"
              className="inline-flex items-center justify-center rounded-lg bg-[#1570D1] px-5 py-3 text-sm font-medium text-[#F6F9FC] transition-colors hover:bg-[#115EB0]"
            >
              Daftar Percuma
            </a>
            <a
              href="/login"
              className="inline-flex items-center justify-center rounded-lg border border-white/20 px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              Log Masuk
            </a>
          </div>
        </div>
      </section>

      {/* ============================== FOOTER ============================== */}
      <footer className="bg-[#05080F] pb-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 border-t border-white/10 pt-10 md:grid-cols-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#1570D1] text-[#F6F9FC]">
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M4 7h16M4 12h10M4 17h16" strokeLinecap="square" />
                  </svg>
                </span>
                <span className="text-sm font-bold tracking-tight text-white">PERSIS</span>
              </div>
              <p className="mt-3 max-w-sm text-xs leading-relaxed text-white/50">
                Perisian sokongan keputusan analisis tender dan penyusunan Senarai Kuantiti
                untuk kontraktor di Malaysia. Pengguna kekal bertanggungjawab menyemak semua
                hasil dan keputusan komersial.
              </p>
            </div>

            <div>
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">Hubungi Kami</h3>
              <ul className="mt-3 space-y-2 text-xs text-white/60">
                <li>
                  <span className="text-white/40">E-mel:</span>{" "}
                  <a href="mailto:hub@persis.my" className="font-medium text-[#7FB6F5] hover:underline">
                    hub@persis.my
                  </a>
                </li>
                <li>
                  <span className="text-white/40">Alamat:</span>
                  <span className="mt-1 block leading-relaxed">
                    No. 21-02, Impian Business Park,<br />
                    Jalan Dato&rsquo; Jaafar 1, Taman Dato&rsquo; Onn,<br />
                    Larkin, 80350 Johor Bahru, Johor
                  </span>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">Pautan</h3>
              <ul className="mt-3 space-y-2 text-xs text-white/60">
                {NAV.map((i) => (
                  <li key={i.href}>
                    <a href={i.href} className="hover:text-white">{i.label}</a>
                  </li>
                ))}
                <li><a href="/terms" className="hover:text-white">Terma Perkhidmatan</a></li>
                <li><a href="/privacy" className="hover:text-white">Dasar Privasi</a></li>
              </ul>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
