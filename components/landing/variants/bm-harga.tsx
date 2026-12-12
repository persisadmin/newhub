import { LandingShell } from "@/components/landing/shell";
import { Hero, StatBand, ComparisonTable, PricingCards, Faq, FinalCta } from "@/components/landing/sections";

/**
 * Variant BM-3 — "Kes Komersial" (sudut ROI).
 *
 * Versi Bahasa Melayu bagi varian "roi". Mengetengahkan wang dan memaparkan
 * pakej secara langsung — telus harga, sesuai sebagai halaman trafik berbayar
 * dan sebagai ujian A/B sama ada memaparkan harga lebih awal meningkatkan
 * penukaran.
 */

export default function BmHargaLanding() {
  return (
    <LandingShell
      variant="bm-harga"
      locale="ms"
      nav={[
        { href: "#kiraan", label: "Kiraannya" },
        { href: "#pakej", label: "Harga" },
        { href: "#soalan", label: "Soalan Lazim" },
      ]}
    >
      <Hero
        eyebrow="Kes komersialnya"
        title="Satu tender membayar"
        highlight="setahun PERSIS."
        subtitle="Menganalisis tender bersaiz sederhana secara manual memakan masa berhari-hari tenaga mahir dan lebih kurang RM 800–2,000 kos buruh. PERSIS melakukannya dalam beberapa minit — dan mengesan kesilapan harga yang diam-diam menelan kos jauh lebih tinggi daripada langganan."
        primary={{ href: "#pakej", label: "Lihat harganya" }}
        secondary={{ href: "#kiraan", label: "Semak kiraannya" }}
        note="Harga ikut tender ditunjukkan di bawah. Angka untuk usaha manual ialah anggaran ilustratif bagi tender bersaiz sederhana."
      />

      {/* The signup offer is now the complimentary tender credit — shown in PricingCards. */}

      <StatBand
        stats={[
          { value: "10 kredit", label: "Satu tender (minimum)" },
          { value: "1 tender", label: "Percuma untuk akaun baharu" },
          { value: "10–100 kredit", label: "Tambah nilai dompet" },
          { value: "Tidak pernah", label: "Kredit luput" },
        ]}
      />

      <ComparisonTable
        id="kiraan"
        title="Apa kos satu tender kepada anda hari ini"
        subtitle="Cara manual terasa percuma kerana kosnya tersebar merentasi gaji dan waktu malam. Apabila diperincikan, ia tidak kelihatan percuma."
        rows={[
          {
            work: "Membaca & mengekstrak keperluan",
            before: "RM 800–2,000 masa QS atau kerani kanan setiap tender",
            after: "Beberapa minit pemprosesan",
          },
          {
            work: "Membina BOQ",
            before: "1–2 hari transkripsi, dengan kesilapan taip untuk dikesan kemudian",
            after: "Dijana secara automatik daripada dokumen",
          },
          {
            work: "Menentukan harga setiap item",
            before: "Berjam-jam panggilan pembekal dan kadar yang separuh diingati",
            after: "Pustaka harga dan penanda aras anda digunakan dalam beberapa saat",
          },
          {
            work: "Satu item yang tersilap harga",
            before: "Boleh melebihi keuntungan keseluruhan kerja",
            after: "Dibenderakan untuk semakan sebelum anda menghantar",
          },
          {
            work: "Tender yang tidak pernah anda bida",
            before: "Kos peluang yang tidak muncul pada sebarang laporan",
            after: "Analisis dalam beberapa minit dan putuskan atas pilihan",
          },
        ]}
        footnote="PERSIS mengenakan bayaran mengikut tender yang diproses, bukan mengikut pengguna. Anda mengesahkan anggaran kredit sebelum sebarang kerja bermula."
        cta={{ href: "#pakej", label: "Lihat harga ikut tender" }}
      />

      <PricingCards
        id="pakej"
        locale="ms"
        title="Harga yang mudah difahami"
        subtitle="Tambah nilai dompet, proses tender. Tiada lesen mengikut pengguna, tiada ikatan tahunan dan tiada langganan."
        footnote="Kredit digunakan untuk pemprosesan tender dan tidak pernah luput; anda melihat dan mengesahkan kosnya dahulu. Tiada langganan. Setiap tender bermula pada 10 kredit, dan dompet boleh ditambah nilai dalam jumlah 10, 20, 30, 50 atau 100 kredit."
      />

      <Faq
        id="soalan"
        title="Soalan yang kontraktor tanya sebelum mendaftar"
        items={[
          {
            q: "Adakah kredit luput?",
            a: "Tidak. Kredit tidak pernah luput dan hanya digunakan apabila anda memproses tender. Anda akan ditunjukkan anggaran kos kredit dan mesti mengesahkannya sebelum apa-apa ditolak.",
          },
          {
            q: "Bagaimana kos pemprosesan ditentukan?",
            a: "Ia berdasarkan saiz dan kerumitan dokumen, dan ditunjukkan kepada anda sebagai anggaran kredit sebelum anda mengesahkannya. Ia bermula pada 10 kredit dan dibulatkan ke atas kepada 5 kredit penuh seterusnya — jadi jumlahnya tetap pada ketika itu, tiada caj tambahan selepasnya, walaupun saluran kerja menggunakan lebih banyak kapasiti AI daripada anggaran.",
          },
          {
            q: "Bolehkan saya mengimbas tender bercetak?",
            a: "Boleh. Pada telefon atau tablet, gunakan Scan Tender untuk merakam halaman mengikut turutan. PERSIS menghimpunkannya menjadi satu PDF dan menjalankan OCR secara automatik, jadi tender bercetak berfungsi sebaik tender digital.",
          },
          {
            q: "Adakah data harga saya dapat dilihat kontraktor lain?",
            a: "Tidak. Pustaka harga, projek dan dokumen anda adalah peribadi kepada akaun anda. Setiap permintaan berskala projek disemak terhadap pemilikan, jadi pengguna lain tidak dapat mencapai data anda dengan meneka ID.",
          },
          {
            q: "Bagaimana jika pengekstrakan tidak sempurna?",
            a: "Item yang tidak dapat dihargakan dengan yakin oleh PERSIS dibenderakan untuk semakan, bukan diagak. Anda boleh meminda sebarang harga sendiri, dan setiap pindaan ditulis ke log audit bersama alasannya.",
          },
          {
            q: "Perlukah saya terikat setahun?",
            a: "Tidak — tiada apa yang perlu diikat. PERSIS ialah bayar-ikut-tender: anda beli kredit bila perlu, kredit tidak pernah luput, dan anda boleh tambah nilai bila-bila masa ada tender untuk diproses.",
          },
        ]}
      />

      <FinalCta
        title="Cubanya pada tender sebenar"
        subtitle="Cipta akaun, proses satu dokumen anda sendiri, dan nilaikannya berbanding jam yang sepatutnya anda habiskan."
        primary={{ href: "/register", label: "Cipta akaun" }}
        secondary={{ href: "/login", label: "Log masuk" }}
      />
    </LandingShell>
  );
}
