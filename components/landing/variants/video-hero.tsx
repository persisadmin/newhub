/**
 * Cinematic landing variant — full-bleed looping video behind a dark scrim.
 *
 * Modelled on the serverasai.com hero. The clip is ambience, not content, so it
 * is muted, looping and playsinline; the poster sits underneath so the hero is
 * composed before a single byte of video arrives.
 *
 * The clip is a night KL skyline. Its headline zone measures ~36/255 mean
 * luminance, so the scrim stays light: enough to seat the type, not so much
 * that it flattens the city lights.
 *
 * Two properties of the source are worth knowing, because both were problems
 * with the previous clip and are not problems here:
 *
 *   1. It loops on its own. First and last frame differ by 0.0, so no
 *      ping-pong or crossfade is needed.
 *   2. Its frame cadence is even — motion sits at ~1.7 per frame with no
 *      repeating spike. The earlier daylight clip spiked every fourth frame
 *      (~8.0 against a ~4.5 baseline), which read as a shake and could only be
 *      smoothed by blurring the image.
 *
 * The source is 640x360 @ 24fps and is upscaled to 1600x900 with lanczos. It
 * has an audio track, which is stripped: a background video must be silent.
 *
 * Content mirrors /lp/access-html — the same three steps and their input/action/
 * output notes, four practical uses, the credit-pricing rules and all five
 * FAQs — so the two pages make identical claims and neither can drift.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { LiveTenderStrip } from "@/components/landing/live-tender-strip";

const VIDEO_SRC = "/video/persis-loop.mp4";
const POSTER_SRC = "/video/persis-loop-poster.jpg";

const NAV = [
  { label: "Cara Kerja", href: "#cara-kerja" },
  { label: "Kegunaan", href: "#kegunaan" },
  { label: "Harga", href: "#harga" },
  { label: "Soalan Lazim", href: "#soalan-lazim" },
];

const PORTALS = [
  { name: "PROLINTAS", href: "https://www.prolintas.com.my/latest-tender-listings/" },
  { name: "KKR", href: "https://www.kkr.gov.my/ms/senarai-tender-sebut-harga" },
  { name: "ePerolehan", href: "https://www.eperolehan.gov.my/en/web/mobile/quotation-tender-notice" },
  { name: "MyProcurement", href: "https://myprocurement.treasury.gov.my/advertisements/tender" },
  { name: "JDN", href: "https://www.jdn.gov.my/senarai-notis-tender-sebut-harga/" },
];

const STEPS = [
  {
    n: "01",
    kicker: "MUAT NAIK",
    title: "Muat Naik Dokumen Tender",
    body: "Muat naik dokumen tender dalam format PDF tulen. Sistem membaca kandungan dokumen untuk mengenal pasti bahagian skop kerja, spesifikasi ringkas dan jadual kuantiti yang berkaitan.",
    note: "Input: Fail PDF tulen",
  },
  {
    n: "02",
    kicker: "SEMAKAN BQ",
    title: "Semak & Susun Maklumat",
    body: "Teliti maklumat yang telah diekstrak dan Senarai Kuantiti (BQ) yang disusun mengikut bahagian. Anda boleh menyemak kuantiti, melaras harga kadar dan menanda item yang memerlukan pengesahan pembekal.",
    note: "Tindakan: Semakan kuantiti, kadar harga & skop oleh pengguna",
  },
  {
    n: "03",
    kicker: "SERAHAN",
    title: "Sediakan Dokumen Serahan",
    body: "Susun dan sediakan dokumen serahan tender yang kemas berdasarkan semakan harga anda untuk pengesahan pengarah projek sebelum dikemukakan kepada pihak klien atau perunding.",
    note: "Output: Ringkasan harga & dokumen serahan sedia disemak",
  },
];

const BENEFITS = [
  {
    n: "01",
    title: "Mengurangkan Kerja Menaip Semula Senarai Kuantiti",
    body: "Daripada menyalin baris demi baris daripada fail PDF ke hamparan kerja secara manual, PERSIS membantu mengekstrak dan menyusun item BQ supaya anda boleh terus memulakan proses semakan.",
  },
  {
    n: "02",
    title: "Semakan Harga dan Kadar yang Lebih Terkawal",
    body: "Paparan berstruktur memudahkan anda menyemak semula harga unit, mengenal pasti item bernilai tinggi dan memastikan tiada bahagian penting tertinggal sebelum harga dimuktamadkan.",
  },
  {
    n: "03",
    title: "Penyediaan Dokumen Serahan yang Tersusun",
    body: "Membantu menghimpunkan jadual harga dan maklumat tender dalam format yang kemas untuk semakan dalaman dan penyediaan dokumen akhir sebelum tarikh tutup serahan.",
  },
  {
    n: "04",
    title: "Tiada Langganan Bulanan yang Membebankan",
    body: "Kekerapan masuk tender tidak selalu sama setiap bulan. Akses berbayar PERSIS menggunakan bayaran sekali sahaja yang sah selamanya tanpa tarikh luput pada akses atau kredit anda.",
  },
];

const PRICE_ROWS: [string, string][] = [
  ["Tempoh Sah Akses", "Kekal — tiada luput"],
  ["Kadar Kredit", "1 kredit = RM1"],
  ["Kos Projek Minimum", "10 kredit"],
  ["Had Siling Kos Projek", "Tiada had siling"],
];

const TOPUPS = ["RM10", "RM20", "RM30", "RM50", "RM100"];

const FAQ = [
  {
    q: "Apakah kredit tender percuma dan apa syaratnya?",
    a: "Setiap akaun baharu disertakan satu kredit tender percuma bernilai 10 kredit dan baki dompet bermula pada 0 kredit. Ia boleh digunakan untuk satu tender dalam format PDF tulen (bukan imbasan gambar). Jika dokumen tidak layak, caj projek penuh diambil daripada baki dompet.",
  },
  {
    q: "Adakah terdapat langganan atau tempoh akses yang tamat?",
    a: "Tidak. PERSIS tiada langganan dan tiada tempoh akses yang tamat. Akaun anda kekal aktif selamanya, dan kredit yang anda beli tidak pernah luput. Anda hanya membayar apabila memproses tender.",
  },
  {
    q: "Bagaimanakah caj satu projek dikira?",
    a: "Caj setiap projek dikira daripada saiz dan kerumitan dokumen, bermula pada minimum 10 kredit dan dibulatkan ke atas kepada 5 kredit penuh seterusnya, dengan tiada had siling. Jumlah penuh ditunjukkan dan disahkan oleh anda sebelum pemprosesan bermula, dan ia ditolak terus daripada baki dompet anda.",
  },
  {
    q: "Bagaimanakah saya menambah nilai dompet?",
    a: "Tambah nilai dalam jumlah tetap: RM10, RM20, RM30, RM50 atau RM100 (10, 20, 30, 50 atau 100 kredit). Kadar tetap ialah 1 kredit = RM1, dan kredit tidak pernah luput. Baki minimum 10 kredit diperlukan untuk memproses tender.",
  },
  {
    q: "Adakah terdapat had saiz dokumen?",
    a: "Tiada had saiz untuk pemprosesan berbayar. Kredit tender percuma hanya meliputi dokumen yang layak; dokumen lain akan dicaj daripada dompet (dengan minimum 10 kredit). Muat naik dahulu dan kos penuh akan dipaparkan sebelum anda mengesahkan.",
  },
];

const CARD =
  "rounded-[10px] border border-[#DADEE5] bg-white shadow-[0_1px_2px_rgba(19,25,34,0.04),0_4px_12px_-4px_rgba(19,25,34,0.06)]";

export default function VideoHeroLanding() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.matchMedia("(max-width: 767px)").matches;
    if (reduce || small) return; // poster only
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const v = videoRef.current;
    if (!v) return;
    // A rejected play() is expected under battery saver or an autoplay policy.
    // The poster underneath is already a composed frame, so there is nothing
    // to report to the visitor.
    v.play().catch(() => undefined);
  }, [ready]);

  return (
    <div className="min-h-screen bg-white font-sans text-[#131922] antialiased">
      {/* ================================ HERO ================================ */}
      <section className="relative isolate overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[#0B1220]">
          <div
            className="absolute inset-0 bg-cover bg-center"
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
          {/* Scrim. The clip is bright daylight, so the copy column needs real
              density; it only thins on the right where no text sits. */}
          <div
            className="absolute inset-0 bg-gradient-to-r from-[#05080F]/80 via-[#05080F]/55 to-[#05080F]/25"
            aria-hidden="true"
          />
          <div
            className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#05080F] via-[#05080F]/50 to-transparent"
            aria-hidden="true"
          />
        </div>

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

        <div className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-28 pt-14 sm:px-6 sm:pb-36 sm:pt-20 lg:px-8 lg:pb-44 lg:pt-24">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-white/85 backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0FA05C]" aria-hidden="true" />
              Perisian sokongan keputusan untuk kontraktor Malaysia
            </span>

            <h1 className="mt-6 text-4xl font-bold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Semakan tender lebih pantas.
              <span className="mt-1 block bg-gradient-to-r from-[#7FB6F5] via-[#A8CCF7] to-[#E4EFFC] bg-clip-text text-transparent">
                BOQ lebih teratur.
              </span>
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-white/80 sm:text-lg">
              PERSIS membaca dokumen tender anda, menyusun Senarai Kuantiti mengikut
              bahagian, dan membantu anda menyemak kadar harga sebelum serahan. Anda
              kekal menyemak setiap nombor dan membuat keputusan komersial muktamad.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <a
                href="/register"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1570D1] px-5 py-3 text-sm font-medium text-[#F6F9FC] shadow-lg shadow-[#1570D1]/25 transition-colors hover:bg-[#115EB0]"
              >
                Daftar &amp; Guna Tender Percuma
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path fillRule="evenodd" d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z" clipRule="evenodd" />
                </svg>
              </a>
              <a
                href="#cara-kerja"
                className="inline-flex items-center justify-center rounded-lg border border-white/25 bg-white/10 px-5 py-3 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-white/15"
              >
                Lihat Cara Ia Berfungsi
              </a>
            </div>

            <p className="mt-6 font-mono text-[11px] uppercase tracking-wider text-white/50">
              Satu kredit tender percuma &bull; Tiada langganan &bull; Tiada tarikh luput
            </p>
          </div>
        </div>
      </section>

      {/* ============================== PORTALS ============================== */}
      <section className="border-b border-[#DADEE5] bg-white py-8">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5D646F]">
              Sumber tender yang dibaca
            </p>
            <ul className="flex flex-wrap items-center gap-x-7 gap-y-2">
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
        </div>
      </section>

      {/* =============================== STEPS =============================== */}
      <section id="cara-kerja" className="border-b border-[#DADEE5] bg-[#F1F3F7] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-start gap-8 md:grid-cols-2 md:gap-10">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#1570D1]">
                Cara Kerja Penyediaan Tender
              </p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
                Tiga langkah tersusun daripada dokumen PDF kepada serahan tender.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[#5D646F]">
                PERSIS menstrukturkan kerja teknikal yang berulang supaya pasukan ukur bahan
                dan pengurusan anda boleh menumpukan perhatian pada semakan dan keputusan.
              </p>
            </div>

            {/* Live tenders beside the heading, at half the container width.
                Compact form: no ticker (it looks broken in a narrow column).
                Renders nothing if the data is unavailable, so the column simply
                collapses rather than leaving a gap. */}
            <LiveTenderStrip compact />
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {STEPS.map((s) => (
              <article key={s.n} className={`flex flex-col p-6 ${CARD}`}>
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-xs font-semibold tracking-wider text-[#1570D1]">
                    LANGKAH {s.n}
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#5D646F]">
                    {s.kicker}
                  </span>
                </div>
                <h3 className="mt-3 text-lg font-bold text-[#131922]">{s.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-[#5D646F]">{s.body}</p>
                <p className="mt-4 border-t border-[#DADEE5] pt-3 font-mono text-[11px] leading-relaxed text-[#5D646F]">
                  {s.note}
                </p>
              </article>
            ))}
          </div>

          <p className="mt-10 max-w-3xl border-l-2 border-[#1570D1] pl-4 text-sm leading-relaxed text-[#5D646F]">
            <strong className="font-semibold text-[#131922]">Perisian sokongan keputusan:</strong>{" "}
            PERSIS dibangunkan untuk membantu penyusunan dan semakan maklumat tender,
            bukan untuk menggantikan pertimbangan profesional anda.
          </p>
        </div>
      </section>

      {/* ============================= BENEFITS ============================= */}
      <section id="kegunaan" className="border-b border-[#DADEE5] bg-white py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-4 lg:col-span-5 lg:sticky lg:top-24">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#1570D1]">
                Kegunaan praktikal di pejabat kontraktor
              </p>
              <h2 className="text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
                Direka untuk realiti kerja tender kontraktor kecil dan sederhana.
              </h2>
              <p className="text-base leading-relaxed text-[#5D646F]">
                Bagi syarikat kontraktor di Malaysia, pasukan yang sama sering menguruskan
                tapak bina sambil mengejar tarikh tutup tender. PERSIS membantu memastikan
                kerja penyediaan tender kekal teratur tanpa bergantung pada salinan manual
                yang berselerak.
              </p>
              <div className="pt-2">
                <a
                  href="/register"
                  className="inline-flex items-center justify-center rounded-lg bg-[#1570D1] px-4 py-2.5 text-sm font-medium text-[#F6F9FC] transition-colors hover:bg-[#115EB0]"
                >
                  Cuba Dengan 1 Projek Percuma
                </a>
              </div>
            </div>

            <div className={`divide-y divide-[#DADEE5] lg:col-span-7 ${CARD}`}>
              {BENEFITS.map((b) => (
                <div key={b.n} className="p-6 sm:p-7">
                  <div className="mb-2 flex items-baseline gap-3">
                    <span className="font-mono text-xs font-bold text-[#1570D1]">{b.n} /</span>
                    <h3 className="text-lg font-bold text-[#131922]">{b.title}</h3>
                  </div>
                  <p className="pl-8 text-sm leading-relaxed text-[#5D646F] sm:text-base">{b.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ============================== PRICING ============================== */}
      <section id="harga" className="border-b border-[#DADEE5] bg-[#F1F3F7] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#1570D1]">
            Harga telus &amp; dompet kredit
          </p>
          <h2 className="mt-3 max-w-2xl text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
            Bayar ikut tender. Tiada langganan, tiada tarikh luput.
          </h2>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-[#5D646F]">
            Setiap akaun bermula dengan satu tender percuma bernilai 10 kredit. Selepas itu,
            tambah nilai dompet dalam jumlah tetap dan gunakan bila-bila masa.
          </p>

          <div className="mt-10 grid gap-6 md:grid-cols-2">
            <div className={`p-6 ${CARD}`}>
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#5D646F]">
                Tawaran pendaftaran baharu
              </p>
              <p className="mt-3 text-3xl font-bold tracking-tight text-[#131922]">
                Satu Projek Baru Percuma
              </p>
              <p className="mt-1 font-mono text-xs text-[#0FA05C]">Bernilai 10 kredit</p>
              <p className="mt-3 text-sm leading-relaxed text-[#5D646F]">
                Setiap akaun baharu disertakan satu kredit tender percuma bernilai 10 kredit,
                dan baki dompet bermula pada 0 kredit. Tender yang layak diproses tanpa
                sebarang bayaran.
              </p>
              <a
                href="/register"
                className="mt-5 inline-flex items-center justify-center rounded-lg bg-[#1570D1] px-4 py-2.5 text-sm font-medium text-[#F6F9FC] transition-colors hover:bg-[#115EB0]"
              >
                Daftar &amp; Guna Tender Percuma
              </a>
            </div>

            <div className="rounded-[10px] border border-[#1570D1] bg-white p-6 shadow-[0_1px_2px_rgba(19,25,34,0.04),0_4px_12px_-4px_rgba(19,25,34,0.06)]">
              <div className="flex items-center justify-between gap-3">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#1570D1]">
                  Bayar ikut tender
                </p>
                <span className="shrink-0 rounded border border-[#DADEE5] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#5D646F]">
                  Tiada langganan
                </span>
              </div>
              <dl className="mt-4 divide-y divide-[#DADEE5]">
                {PRICE_ROWS.map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="text-sm text-[#5D646F]">{k}</dt>
                    <dd className="text-right text-sm font-semibold text-[#131922]">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 font-mono text-[11px] uppercase tracking-wider text-[#5D646F]">
                Tambah nilai dompet
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {TOPUPS.map((t) => (
                  <span
                    key={t}
                    className="rounded border border-[#DADEE5] bg-[#F1F3F7] px-2.5 py-1 font-mono text-xs text-[#252E3D]"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <p className="mt-8 font-mono text-[11px] leading-relaxed text-[#5D646F]">
            Baki minimum 10 kredit diperlukan untuk memproses tender. Kredit yang dibeli
            tidak pernah luput.
          </p>
        </div>
      </section>

      {/* ================================ FAQ ================================ */}
      <section id="soalan-lazim" className="bg-white py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#1570D1]">
            Soalan lazim (FAQ)
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight text-[#131922] sm:text-4xl">
            Penjelasan terperinci mengenai tawaran percubaan, kredit dan akses.
          </h2>

          <div className="mt-8 divide-y divide-[#DADEE5] border-y border-[#DADEE5]">
            {FAQ.map((f, i) => (
              <details key={f.q} className="group py-5">
                <summary className="flex cursor-pointer items-start justify-between gap-4 text-base font-semibold text-[#131922]">
                  <span>
                    <span className="font-mono text-[#5D646F]">{i + 1}. </span>
                    {f.q}
                  </span>
                  <span
                    className="shrink-0 font-mono text-lg leading-none text-[#1570D1] transition-transform group-open:rotate-45"
                    aria-hidden="true"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-[#5D646F]">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* =============================== CLOSE =============================== */}
      <section className="bg-[#05080F] py-24">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Susun dokumen tender dan Senarai Kuantiti dengan lebih teratur.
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
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">
                Hubungi Kami
              </h3>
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
                    No. 21-02, Impian Business Park,
                    <br />
                    Jalan Dato&rsquo; Jaafar 1, Taman Dato&rsquo; Onn,
                    <br />
                    Larkin, 80350 Johor Bahru, Johor
                  </span>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-white">
                Pautan
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-white/60">
                {NAV.map((i) => (
                  <li key={i.href}>
                    <a href={i.href} className="hover:text-white">
                      {i.label}
                    </a>
                  </li>
                ))}
                <li>
                  <a href="/terms" className="hover:text-white">Terma Perkhidmatan</a>
                </li>
                <li>
                  <a href="/privacy" className="hover:text-white">Dasar Privasi</a>
                </li>
                <li>
                  <a href="/step-by-step" className="hover:text-white">
                    Panduan Pengguna
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
