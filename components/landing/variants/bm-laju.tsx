import { Table2, LineChart, Flag, FileCheck, Upload, ShieldCheck, ClipboardList } from "lucide-react";
import { LandingShell } from "@/components/landing/shell";
import { FreeStarterOffer } from "@/components/landing/free-starter-offer";
import { Hero, StatBand, PipelineStrip, NumberedSteps, FeatureGrid, ComparisonTable, FinalCta } from "@/components/landing/sections";

/**
 * Homepage BM-1 — "Bantuan Penyediaan Tender".
 *
 * Ditulis untuk kontraktor: apa yang PERSIS bantu pada setiap peringkat
 * penyediaan tender, daripada membaca dokumen sehingga pakej penyerahan.
 */

const PIPELINE = [
  { icon: Upload, label: "Muat Naik Tender" },
  { icon: ClipboardList, label: "Baca Keperluan" },
  { icon: Table2, label: "Susun BOQ" },
  { icon: LineChart, label: "Semak Harga" },
  { icon: Flag, label: "Tanda Risiko" },
  { icon: FileCheck, label: "Sedia Hantar" },
];

export default function BmLajuLanding() {
  return (
    <LandingShell
      variant="bm-laju"
      locale="ms"
      nav={[
        { href: "#caranya", label: "Cara PERSIS membantu" },
        { href: "#hasil", label: "Apa yang anda dapat" },
        { href: "#banding", label: "Sebelum & selepas" },
      ]}
    >
      <Hero
        eyebrow="Untuk kontraktor yang menyediakan tender setiap minggu"
        title="Penyediaan tender yang"
        highlight="lebih tersusun, lebih yakin."
        subtitle="PERSIS membantu pasukan anda membaca dokumen tender, menyusun Bill of Quantities, menyemak harga dan menyediakan pakej penyerahan. Anda kekal mengawal keputusan komersial — PERSIS menguruskan kerja perkeranian di sebaliknya."
        primary={{ href: "/register", label: "Mulakan tender pertama" }}
        secondary={{ href: "#caranya", label: "Lihat cara PERSIS membantu" }}
      >
        <PipelineStrip steps={PIPELINE} />
      </Hero>

      {/* Signup free-credit offer retired: Essential Access must be purchased. */}

      <StatBand
        id="hasil"
        stats={[
          { value: "1 dokumen", label: "Satu muat naik untuk memulakan" },
          { value: "BOQ", label: "Disusun secara automatik" },
          { value: "Setiap angka", label: "Ada sumber yang boleh disemak" },
          { value: "Lebih yakin", label: "Sebelum tender dihantar" },
        ]}
      />

      <NumberedSteps
        id="caranya"
        title="Tiga peringkat bantuan PERSIS"
        subtitle="Daripada dokumen mentah kepada pakej tender yang sedia untuk disemak dan dihantar."
        steps={[
          {
            title: "Muat naik dokumen tender",
            desc: "PDF, Word, teks biasa atau imbasan telefon. PERSIS membaca nombor tender, agensi, tarikh tutup, skop dan keperluan, kemudian menyusun semuanya di satu tempat untuk anda semak.",
          },
          {
            title: "PERSIS bantu struktur dan harga",
            desc: "Keperluan tender ditukar menjadi Bill of Quantities yang tersusun. Setiap item dipadankan dengan pustaka harga anda sendiri dan penanda aras; item yang kurang pasti dibenderakan, bukan diagak.",
          },
          {
            title: "Anda semak, PERSIS siapkan penyerahan",
            desc: "Laraskan apa-apa yang memerlukan keputusan anda, kemudian jana jadual harga, penyata kaedah, spesifikasi dan senarai semak sebagai satu pakej penyerahan yang konsisten.",
          },
        ]}
      />

      <FeatureGrid
        title="Bantuan PERSIS pada setiap peringkat penyediaan tender"
        subtitle="Bukan sekadar mengekstrak teks — PERSIS membantu pasukan anda membuat keputusan yang lebih baik, lebih awal."
        items={[
          { icon: ClipboardList, title: "Faham keperluan tender", desc: "Skop, borang, tarikh dan syarat penting dikeluarkan daripada dokumen supaya tiada keperluan yang terlepas pandang." },
          { icon: Table2, title: "BOQ berstruktur", desc: "Item, kuantiti dan unit disusun dalam format yang boleh terus disemak dan dihargakan oleh pasukan anda." },
          { icon: LineChart, title: "Harga daripada data anda", desc: "Pustaka harga kontraktor, penanda aras dan strategi hibrid digunakan untuk mencadangkan kadar bagi setiap item." },
          { icon: Flag, title: "Semakan risiko", desc: "Harga hilang, kadar menyimpang, padanan lemah dan unit tidak sepadan dibenderakan sebelum tender dihantar." },
          { icon: FileCheck, title: "Dokumen penyerahan", desc: "Buku kerja BOQ, jadual harga, penyata kaedah, spesifikasi dan senarai semak dijana bersama sebagai satu pakej." },
          { icon: ShieldCheck, title: "Jejak audit", desc: "Setiap muat naik, pindaan dan harga direkodkan supaya anda boleh mengesan setiap angka kembali kepada sumbernya." },
        ]}
      />

      <ComparisonTable
        id="banding"
        title="Penyediaan tender: sebelum dan dengan PERSIS"
        subtitle="Anggaran ilustratif untuk tender bersaiz sederhana. Angka manual ialah masa yang pasukan anda sudah pun luangkan."
        rows={[
          {
            work: "Membaca & menyenaraikan keperluan",
            before: "Berjam-jam menanda dokumen dan menaip semula ke dalam senarai kerja",
            after: "Diekstrak dan disusun dalam beberapa minit untuk disemak",
          },
          {
            work: "Membina BOQ",
            before: "Transkripsi manual ke dalam hamparan — setiap baris berisiko tersilap taip",
            after: "BOQ berstruktur dengan ayat asal tender dikekalkan",
          },
          {
            work: "Mencari dan menyemak harga",
            before: "Panggilan pembekal, fail lama dan agakan yang sukar dipertahankan",
            after: "Pustaka harga dan penanda aras anda digunakan serta-merta",
          },
          {
            work: "Menyemak risiko",
            before: "Kesilapan harga hanya ditemui selepas tender dihantar",
            after: "Item berisiko dibenderakan semasa semakan, sebelum dihantar",
          },
          {
            work: "Menyediakan dokumen penyerahan",
            before: "Dibina semula daripada awal untuk setiap tender",
            after: "Dijana sebagai satu pakej yang konsisten",
          },
        ]}
        footnote="Apabila penyediaan tender bersepah antara e-mel, hamparan dan fail lama, masa dan ketelitian anda yang hilang. PERSIS menyatukan kerja itu — keputusan komersial tetap milik anda."
        cta={{ href: "/register", label: "Mulakan sekarang" }}
      />

      <FinalCta
        title="Tender seterusnya, lebih tersusun."
        subtitle="Biarkan PERSIS menguruskan kerja perkeranian penyediaan tender, supaya pasukan anda boleh fokus pada strategi, harga dan keputusan yang menang."
        primary={{ href: "/register", label: "Mulakan sekarang" }}
        secondary={{ href: "/login", label: "Log masuk" }}
      />
    </LandingShell>
  );
}