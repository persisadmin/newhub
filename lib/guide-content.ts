/**
 * Bilingual content for the step-by-step user guide.
 *
 * Both languages live here so the two versions cannot drift — the same facts,
 * the same numbers, the same screenshots. English is the reference; the Malay
 * is a translation of it, not a separate draft.
 *
 * Every factual claim here was read out of the code or off the deployed UI:
 * file types and the 20 MB cap from the upload route, the 30-page scan batch
 * from the scanner component, the flag vocabulary from ReviewFlag in
 * lib/domain/types.ts, the credit ladder from lib/packages.ts, the free-retry
 * rule from charge-decision.ts, and the deliverable filenames from
 * lib/services/documents/builders.ts.
 */

export interface GuideStep {
  n: number;
  title: string;
  body: string;
  bullets?: string[];
}

export interface GuideSection {
  id: string;
  kicker: string;
  title: string;
  intro: string;
  steps: GuideStep[];
  callout?: { tone: "info" | "warn"; title: string; body: string };
  image?: { src: string; alt: string; caption: string };
}

export interface GuideCopy {
  language: "en" | "ms";
  languageName: string;
  otherLanguageName: string;
  otherLanguageHref: string;
  pageTitle: string;
  metaDescription: string;
  intro: string;
  updated: string;
  sections: GuideSection[];
  disclaimerTitle: string;
  disclaimerBody: string;
  contactTitle: string;
  contactBody: string;
}

/* ------------------------------------------------------------------ */
/* English — the reference version                                      */
/* ------------------------------------------------------------------ */

const EN: GuideCopy = {
  language: "en",
  languageName: "English",
  otherLanguageName: "Bahasa Melayu",
  otherLanguageHref: "/step-by-step?lang=ms",
  pageTitle: "Step-by-Step User Guide — PERSIS",
  metaDescription:
    "A practical guide for Malaysian contractors: how to upload a tender document, review the extracted Bill of Quantities, resolve flagged items, and prepare a bid using PERSIS.",
  intro:
    "This guide walks you through a tender from upload to submission. It is written for contractors, estimators and QS staff — no technical background needed. Follow the steps in order and you will end up with a priced Bill of Quantities, a review-ready document pack, and a Bahasa Melayu strategy briefing to talk your team through.",
  updated: "15 December 2026",
  disclaimerTitle: "Important: PERSIS supports your judgement — it does not replace it",
  disclaimerBody:
    "PERSIS is a decision-support tool. It is not a substitute for a qualified Quantity Surveyor or for your own professional judgement. Before you submit any tender you must verify the rates, obtain supplier quotations, and confirm compliance with the tender's own requirements. Extraction can also miss or misread items in poorly scanned or unusually formatted documents — that is why every estimate, missing price and derived quantity is flagged for a human to check. The final pricing and the decision to bid remain yours.",
  contactTitle: "Still stuck?",
  contactBody:
    "Email hub@persis.my from your registered address and we will help. Include your registered email and, for payment issues, your payment receipt.",
  sections: [
    {
      id: "overview",
      kicker: "Section 1",
      title: "What PERSIS actually does",
      intro:
        "Before the how-to, it helps to know what you are getting. PERSIS takes a tender document and returns a working set of numbers — but it does it in a specific way, and those specifics matter for how much you can trust each figure.",
      steps: [
        {
          n: 1,
          title: "It extracts the Bill of Quantitiities from your document",
          body: "PERSIS reads the whole file and pulls out the work items: the item code, the description, the unit and the quantity. It finds the quantity schedule wherever it sits — including past page 30, which is where it often hides behind the forms and the preamble.",
        },
        {
          n: 2,
          title: "It reads your drawings too",
          body: "Quantities that are never written in the document are usually drawn. PERSIS identifies drawing sheets, extracts areas and runs, and merges them into the same BOQ. Every such line is tagged as derived and is never priced automatically.",
        },
        {
          n: 3,
          title: "It matches prices against your own pricing and Malaysian benchmarks",
          body: "Each item is matched against the contractor prices you have loaded, and against published Malaysian rate schedules such as the JKR Jadual Kadar Kerja. Every price carries its source, so you can see where each number came from.",
        },
        {
          n: 4,
          title: "It flags anything that needs a human decision",
          body: "A missing price, a price far from the benchmark, a low-confidence match, a unit mismatch, an estimate rather than a firm rate, a quantity derived from a drawing — each is flagged and routed to you. Nothing is quietly guessed.",
        },
        {
          n: 5,
          title: "It maps figures back to their source",
          body: "Drawing-derived lines record the page, the drawing number and the arithmetic that produced the quantity. You can always trace a number back to where it came from.",
        },
        {
          n: 6,
          title: "It generates your deliverable pack",
          body: "BOQ workbook, priced schedule, method statement, scope of work, preliminaries and technical checklist — generated as downloadable files once processing completes.",
        },
        {
          n: 7,
          title: "It gives you a Bahasa Melayu strategy briefing",
          body: "An audio briefing in Bahasa Melayu, written in the voice of an experienced Malaysian contractor: the risks, the site realities and the decisions that matter for this particular tender.",
        },
      ],
      callout: {
        tone: "info",
        title: "One idea worth carrying through this whole guide",
        body: "PERSIS does not hide uncertainty. Where it is unsure, it says so and leaves the item for you. A flagged item is not a failure of the tool — it is the tool telling you exactly where your attention is needed.",
      },
    },
    {
      id: "getting-started",
      kicker: "Section 2",
      title: "Getting started and uploading your document",
      intro:
        "PERSIS walks you through three short steps to create a project. You can change everything later, so nothing here is irreversible.",
      steps: [
        {
          n: 1,
          title: "Create your account",
          body: "Register at persis.my. Every new account starts with one free tender credit worth 10 credits, and your wallet balance begins at 0. There is no subscription and no expiry date.",
        },
        {
          n: 2,
          title: "Name your project",
          body: "Click New Project, then give the tender a name you will recognise later — usually the project title from the tender document. Add a short description if it helps your team tell two similar tenders apart.",
          bullets: [
            "Use the project title as it appears on the tender document",
            "Add the client or agency if you are handling several tenders at once",
            "You can rename it afterwards",
          ],
        },
        {
          n: 3,
          title: "Upload the tender document",
          body: "Upload a PDF, DOCX or TXT file, up to 20 MB. Drag and drop it onto the panel, or click to browse. You can also skip this step and upload later.",
          bullets: [
            "PDF is the best format — it is read most reliably",
            "Scanned PDFs are fine; PERSIS runs OCR automatically",
            "One file per tender. If you have separate documents, merge them first, in order",
          ],
        },
        {
          n: 4,
          title: "Fine-tune region and pricing (optional)",
          body: "Set your region and any pricing adjustments so PERSIS benchmarks against the right local rates. The screen says it is safe to skip — you can change it at any point before or after processing.",
        },
        {
          n: 5,
          title: "Check the credit cost before you commit",
          body: "When you press Process tender, a dialog shows the exact cost before anything is charged: your current balance, the processing cost, and what your balance will be afterwards. The cost depends on the document size, starts at 10 credits, and is rounded up to the next whole 5 credits. It is fixed at the amount shown — there are no further charges afterwards.",
          bullets: [
            "Read the figure before you confirm, not after",
            "The estimate is shown to you for a reason: nothing is deducted until you agree",
            "Credits never expire",
          ],
        },
      ],
      image: {
        src: "/guide/07-cost-confirm.png",
        alt: "The confirm-processing dialog showing the wallet balance, the 60-credit processing cost and the balance after processing",
        caption:
          "The cost is confirmed before processing starts. Nothing is deducted until you agree to the amount shown.",
      },
    },
    {
      id: "scan",
      kicker: "Section 3",
      title: "Scanning a hard-copy tender",
      intro:
        "If your tender is a printed copy, you can photograph it with your phone or tablet instead of hunting for a PDF.",
      steps: [
        {
          n: 1,
          title: "Open Scan Tender on the project",
          body: "On a phone or tablet, open your project and use Scan Tender to photograph the pages.",
        },
        {
          n: 2,
          title: "Photograph the pages in order",
          body: "Up to 30 pages per scan batch. For a longer document, scan it in two or more batches and keep the page order.",
          bullets: [
            "Good light matters more than anything else — avoid shadows falling across the page",
            "Keep the page flat and fill the frame; do not photograph at an angle",
            "Photograph the page upright, not rotated",
            "One page at a time, and check each capture before moving on",
          ],
        },
        {
          n: 3,
          title: "Let PERSIS assemble and read it",
          body: "PERSIS builds the pages into a PDF in the order you shot them and runs OCR automatically, so you do not need to clean up the scans yourself.",
        },
      ],
      callout: {
        tone: "warn",
        title: "The one thing that most affects scan quality",
        body: "A flat, evenly lit, full-frame page reads far better than a tilted photo in dim light. If a page comes out crooked or dark, retake that single page — you do not need to redo the whole batch.",
      },
    },
    {
      id: "results",
      kicker: "Section 4",
      title: "Reviewing your results",
      intro:
        "Processing usually takes a few minutes. The progress bar shows every stage live, so you can see exactly what PERSIS is working on and how far along it is.",
      steps: [
        {
          n: 1,
          title: "Watch the pipeline",
          body: "The stages run in order: document processing, text extraction, reading drawings, tender info, material extraction, work and process, BOQ generation, price matching, pricing analysis, strategy briefing, document generation. You can leave the page and come back — processing continues in the background.",
        },
        {
          n: 2,
          title: "Open the deliverables first",
          body: "The Generated Deliverables card holds every file produced: the BOQ workbook, the priced schedule, the method statement, the scope of work and the technical checklist. Download what you need, then work through the flags.",
        },
        {
          n: 3,
          title: "Work through the tabs",
          body: "The workspace has five tabs that let you check the work from different angles.",
          bullets: [
            "Tender Info — the extracted client, scope, deadlines and requirements",
            "BOQ — every extracted line with its description, unit and quantity",
            "Pricing — each item's price and where that price came from",
            "Review — only the items flagged for your attention",
            "History — every processing run on this project, with its outcome",
          ],
        },
        {
          n: 4,
          title: "Resolve the flagged items",
          body: "Open the Review tab. This is where PERSIS hands you back the decisions it will not make for you.",
          bullets: [
            "Missing price — no price was found; enter your own",
            "Off benchmark — the price is far from the published rate; check it",
            "Low match confidence — the item was matched but not confidently",
            "Unit mismatch — the unit does not match the rate schedule; confirm the unit",
            "Estimate — the price is a model estimate, not a firm rate",
            "Derived quantity — the quantity came off a drawing; verify the measurement",
          ],
        },
        {
          n: 5,
          title: "Record your manual overrides",
          body: "When you change a price or settle a flag, the change is recorded in the audit trail against that item. You will always be able to see what was machine-suggested and what you decided.",
        },
        {
          n: 6,
          title: "Listen to the strategy briefing",
          body: "The Site Strategy Briefing is an audio briefing in Bahasa Melayu for this specific tender. Press Play briefing to hear it. Use Pause to stop it partway and Resume to continue from the same point, and open Transcript if you would rather read it.",
        },
      ],
      image: {
        src: "/guide/08-pipeline.png",
        alt: "The processing pipeline showing all stages with a live progress percentage and elapsed time",
        caption:
          "Every stage is visible while it runs. If a stage fails, this is where you see which one.",
      },
    },
    {
      id: "credits",
      kicker: "Section 5",
      title: "Credits, retries and what to remember",
      intro:
        "How the billing works, and the things that will save you a costly mistake.",
      steps: [
        {
          n: 1,
          title: "Credits never expire",
          body: "Credits you buy stay in your wallet. If you top up in a quiet month, that credit is still there when the tender comes in.",
        },
        {
          n: 2,
          title: "Top-ups add to your balance",
          body: "Add value in fixed amounts — RM10, RM20, RM30, RM50 or RM100, at 1 credit = RM1. A top-up adds to what you already have; it does not replace it. Your balance must hold at least 10 credits to process a tender.",
        },
        {
          n: 3,
          title: "One free retry per project",
          body: "If an attempt fails, your project gets one free retry, applied automatically. You are not charged a second time for the same failed attempt.",
        },
        {
          n: 4,
          title: "Failed extraction is refunded",
          body: "If a run finishes with no usable BOQ lines, the charge is reversed automatically and the attempt is marked as refunded. You do not need to ask for it back.",
        },
        {
          n: 5,
          title: "A larger tender costs more",
          body: "The cost scales with the size and complexity of the document, starting at 10 credits and rounded up to the next whole 5 credits, with no ceiling. The exact figure is shown before you commit.",
        },
      ],
      callout: {
        tone: "warn",
        title: "Before you submit: the checks that are yours to do",
        body: "PERSIS flags what it is unsure about. It cannot check whether your supplier has actually quoted that rate, whether the tender's own conditions are met, or whether a derived quantity matches your site measurement. Verify the rates, obtain the quotations, and confirm tender compliance before anything goes out. Your name goes on the submission.",
      },
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Bahasa Melayu                                                        */
/* ------------------------------------------------------------------ */

const MS: GuideCopy = {
  language: "ms",
  languageName: "Bahasa Melayu",
  otherLanguageName: "English",
  otherLanguageHref: "/step-by-step?lang=en",
  pageTitle: "Panduan Pengguna Langkah demi Langkah — PERSIS",
  metaDescription:
    "Panduan praktikal untuk kontraktor Malaysia: cara memuat naik dokumen tender, menyemak Senarai Kuantiti yang diekstrak, menyelesaikan item yang ditanda, dan menyediakan tender menggunakan PERSIS.",
  intro:
    "Panduan ini membawa anda melalui satu tender dari muat naik sehingga penghantaran. Ia ditulis untuk kontraktor, penentu harga dan pasukan QS — tiada latar belakang teknikal diperlukan. Ikuti langkah mengikut urutan dan anda akan mendapat Senarai Kuantiti yang sudah berharga, satu pakej dokumen sedia semak, dan taklimat strategi dalam Bahasa Melayu untuk dibincangkan bersama pasukan anda.",
  updated: "15 Disember 2026",
  disclaimerTitle: "Penting: PERSIS menyokong penilaian anda — ia tidak menggantikannya",
  disclaimerBody:
    "PERSIS ialah perisian sokongan keputusan. Ia bukan pengganti Quantity Surveyor yang bertauliah atau judgment profesional anda sendiri. Sebelum menghantar sebarang tender, anda mesti menyemak kadar harga, mendapatkan sebut harga pembekal, dan mengesahkan pematuhan terhadap syarat-syarat tender itu sendiri. Ekstraksi juga boleh terlepas atau salah baca item dalam dokumen yang poorly scanned atau berformat tidak biasa — sebab itulah setiap anggaran, harga yang tiada, dan kuantiti terhasil ditanda untuk semakan manusia. Harga akhir dan keputusan untuk membida tender kekal di tangan anda.",
  contactTitle: "Masih kecewa?",
  contactBody:
    "E-mel hub@persis.my dari alamat e-mel berdaftar anda dan kami akan membantu. Sertakan alamat e-mel berdaftar anda dan, jika isu pembayaran, resit pembayaran anda.",
  sections: [
    {
      id: "overview",
      kicker: "Bahagian 1",
      title: "Apa yang sebenarnya PERSIS lakukan",
      intro:
        "Sebelum masuk kepada cara-cara, adalah baik untuk mengetahui apa yang anda akan diterima. PERSIS mengambil dokumen tender dan memulangkan set nombor yang boleh digunakan — tetapi ia melakukannya dengan cara tertentu, dan perincian itu penting bagi menentukan berapa jauh anda boleh mempercayai setiap angka.",
      steps: [
        {
          n: 1,
          title: "Ia mengekstrak Senarai Kuantiti daripada dokumen anda",
          body: "PERSIS membaca keseluruhan fail dan mengeluarkan item kerja: kod item, keterangan, unit dan kuantiti. Ia mencari jadual kuantiti di mana sahaja ia berada — termasuk selepas muka surat 30, di mana ia biasanya tersembunyi di sebalik borang dan Mukadimah.",
        },
        {
          n: 2,
          title: "Ia turut membaca lukisan anda",
          body: "Kuantiti yang tidak pernah ditulis dalam dokumen biasanya dilukis. PERSIS mengenal pasti muka surat lukisan, mengekstrak luas dan panjang, lalu menggabungkannya ke dalam BQ yang sama. Setiap baris seperti itu ditandakan sebagai terhasil dan tidak pernah diberi harga secara automatik.",
        },
        {
          n: 3,
          title: "Ia memadankan harga dengan harga kontraktor anda dan benchmark Malaysia",
          body: "Setiap item dipadankan dengan harga kontraktor yang anda telah muat naik, dan dengan jadual kadar kerja Malaysia yang diterbitkan seperti JKR Jadual Kadar Kerja. Setiap harga membawa sumbernya, jadi anda boleh melihat dari mana setiap angka berasal.",
        },
        {
          n: 4,
          title: "Ia menanda apa-apa yang memerlukan keputusan manusia",
          body: "Harga yang tiada, harga yang jauh dari benchmark, padanan yang kurang yakin, unit yang tidak sepadan, anggaran dan bukan kadar firmly, kuantiti terhasil daripada lukisan — setiap satu ditanda dan dihantar kepada anda. Tiada apa-apa yang direka diam-diam.",
        },
        {
          n: 5,
          title: "Ia memetakan angka kembali kepada sumbernya",
          body: "Baris terhasil daripada lukisan merekodkan muka surat, nombor lukisan dan pengiraan yang menghasilkan kuantiti itu. Anda sentiasa boleh dijejak satu nombor balik ke tempat asalnya.",
        },
        {
          n: 6,
          title: "Ia menjana pakej serahan anda",
          body: "BOQ dalam Excel, jadual kadar harga, metod statement, skop kerja, preliminaries dan senarai semak teknikal — dijana sebagai fail yang boleh dimuat turun selepas pemprosesan selesai.",
        },
        {
          n: 7,
          title: "Ia memberi anda taklimat strategi dalam Bahasa Melayu",
          body: "Taklimat audio dalam Bahasa Melayu, ditulis dalam suara kontraktor Malaysia yang berpengalaman: risiko, realiti tapak, dan keputusan yang penting bagi tender ini.",
        },
      ],
      callout: {
        tone: "info",
        title: "Satu idea yang perlu dibawa sepanjang panduan ini",
        body: "PERSIS tidak menyembunyikan ketidakpastian. Di mana ia tidak pasti, ia mengatakannya dan meninggalkan item itu kepada anda. Item yang ditanda bukan kegagalan alat — ia alat memberitahu anda dengan tepat di mana perhatian anda diperlukan.",
      },
    },
    {
      id: "getting-started",
      kicker: "Bahagian 2",
      title: "Memula dan memuat naik dokumen anda",
      intro:
        "PERSIS membawa anda melalui tiga langkah ringkas untuk membuka projek. Anda boleh mengubah semuanya kemudian, jadi tiada apa-apa di sini yang tidak boleh dibatalkan.",
      steps: [
        {
          n: 1,
          title: "Cipta akaun anda",
          body: "Daftar di persis.my. Setiap akaun baharu bermula dengan satu kredit tender percuma bernilai 10 kredit, dan baki dompet anda bermula pada 0. Tiada langganan dan tiada tarikh luput.",
        },
        {
          n: 2,
          title: "Namakan projek anda",
          body: "Klik New Project, kemudian berikan nama tender yang anda akan kenali kemudian — biasanya tajuk projek daripada dokumen tender. Tambah penerangan ringkas jika ia membantu pasukan anda membezakan dua tender yang serupa.",
          bullets: [
            "Gunakan tajuk projek seperti yang tertulis dalam dokumen tender",
            "Tambah nama klien atau agensi jika anda mengendalikan beberapa tenders serentak",
            "Anda boleh menukar nama selepas ini",
          ],
        },
        {
          n: 3,
          title: "Muat naik dokumen tender",
          body: "Muat naik fail PDF, DOCX atau TXT, sehingga 20 MB. Seret dan lepas ke dalam panel, atau klik untuk memilih. Anda juga boleh melangkau langkah ini dan muat naik kemudian.",
          bullets: [
            "Format PDF adalah yang terbaik — ia dibaca paling boleh dipercayai",
            "PDF yang diimbas juga ok; PERSIS menjalankan OCR secara automatik",
            "Satu fail setiap tender. Jika anda ada dokumen berasingan, gabungkan dahulu mengikut urutan",
          ],
        },
        {
          n: 4,
          title: "Tetapkan wilayah dan harga (pilihan)",
          body: "Tetapkan wilayah dan sebarang pelarasan harga supaya PERSIS membandingkan dengan kadar tempatan yang betul. Skrin ini selamat dilangkau — anda boleh mengubahnya pada bila-bila masa sebelum atau selepas pemprosesan.",
        },
        {
          n: 5,
          title: "Semak kos kredit sebelum anda bersetuju",
          body: "Apabila anda tekan Process tender, satu dialog memaparkan kos tepat sebelum apa-apa dita Potong: baki semasa anda, kos pemprosesan, dan baki selepas itu. Kos bergantung pada saiz dokumen, bermula pada 10 kredit, dan dibulatkan ke atas kepada 5 kredit penuh seterusnya. Ia tetap pada jumlah yang ditunjukkan — tiada caj tambahan selepas itu. Kredit tidak pernah luput.",
          bullets: [
            "Baca jumlah sebelum mengesahkan, bukan selepas",
            "Anggaran ini ditunjukkan atas sebab: tiada apa-apa ditolak sehingga anda bersetuju",
            "Kredit tidak pernah luput",
          ],
        },
      ],
      image: {
        src: "/guide/07-cost-confirm.png",
        alt: "Dialog pengesahan pemprosesan yang memaparkan baki dompet, kos pemprosesan 60 kredit dan baki selepas pemprosesan",
        caption:
          "Kos disahkan sebelum pemprosesan bermula. Tiada apa-apa ditolak sehingga anda bersetuju dengan jumlah yang ditunjukkan.",
      },
    },
    {
      id: "scan",
      kicker: "Bahagian 3",
      title: "Mengimbas tender salinan keras",
      intro:
        "Jika tender anda adalah salinan bercetak, anda boleh mengambil gambarnya dengan telefon atau tablet dan tidak perlu mencari PDF.",
      steps: [
        {
          n: 1,
          title: "Buka Scan Tender pada projek",
          body: "Pada telefon atau tablet, buka projek anda dan gunakan Scan Tender untuk mengambil gambar muka surat.",
        },
        {
          n: 2,
          title: "Ambil gambar muka surat mengikut urutan",
          body: "Hingga 30 muka surat bagi setiap kumpulan imbasan. Untuk dokumen yang lebih panjang, imbas dalam dua atau lebih kumpulan dan kekalkan urutan muka surat.",
          bullets: [
            "Cahaya yang baik lebih penting daripada apa-apa yang lain — elakkan bayang yang jatuh ke atas muka surat",
            "Letakkan muka surat rata dan memenuhi bingkai; jangan ambil gambar pada condong",
            "Ambil gambar muka surat secara menegak, bukan condong",
            "Satu muka surat pada satu masa, dan semak setiap tangkapan sebelum meneruskan",
          ],
        },
        {
          n: 3,
          title: "Biarkan PERSIS menggabungkan dan membacanya",
          body: "PERSIS membina muka surat itu menjadi PDF mengikut urutan yang anda ambil dan menjalankan OCR secara automatik, jadi anda tidak perlu membersihkan imbasan sendiri.",
        },
      ],
      callout: {
        tone: "warn",
        title: "Satu perkara yang paling mempengaruhi kualiti imbasan",
        body: "Muka surat yang rata, pencahayaan sekata dan memenuhi bingkai jauh lebih mudah dibaca berbanding gambar condong dalam keadaan malap. Jika sesuatu muka surat keluar senget atau gelap, ambil semula muka surat tunggal itu — anda tidak perlu mengulang keseluruhan kumpulan.",
      },
    },
    {
      id: "results",
      kicker: "Bahagian 4",
      title: "Menyemak hasil anda",
      intro:
        "Pemprosesan biasanya mengambil beberapa minit. Bar kemajuan menunjukkan setiap peringkat secara langsung, jadi anda dapat melihat dengan tepat apa yang PERSIS sedang kerjakan dan sejauh mana ia sudah berjalan.",
      steps: [
        {
          n: 1,
          title: "Perhatikan gladiah paip",
          body: "Peringkat berjalan mengikut urutan: pemprosesan dokumen, ekstraksi teks, bacaan lukisan, maklumat tender, ekstraksi bahan, kerja dan proses, penjanaan BQ, pemadanan harga, analisis harga, taklimat strategi, penjanaan dokumen. Anda boleh tinggalkan halaman dan kembali — pemprosesan terus berjalan di latar belakang.",
        },
        {
          n: 2,
          title: "Buka hasil deliverables dahulu",
          body: "Kad Generated Deliverables menyimpan setiap fail yang dihasilkan: BOQ dalam Excel, jadual kadar harga, metod statement, skop kerja dan senarai semak teknikal. Muat turun yang anda perlukan, kemudiananganese item yang ditanda.",
        },
        {
          n: 3,
          title: "Kerjakan melalui tab",
          body: "Ruang kerja ini mempunyai lima tab yang membolehkan anda menyemak kerja daripada sudut berbeza.",
          bullets: [
            "Tender Info — klien, skop, tarikh akhir dan keperluan yang diekstrak",
            "BOQ — setiap baris yang diekstrak dengan keterangan, unit dan kuantiti",
            "Pricing — harga setiap item dan dari mana harga itu berasal",
            "Review — hanya item yang ditanda untuk perhatian anda",
            "History — setiap larian pemprosesan bagi projek ini, termasuk hasilnya",
          ],
        },
        {
          n: 4,
          title: "Selesaikan item yang ditanda",
          body: "Buka tab Review. Di sinilah PERSIS menyerahkan balik keputusan yang ia tidak akan buat untuk anda.",
          bullets: [
            "Missing price — tiada harga ditemui; masukkan harga anda sendiri",
            "Off benchmark — harga jauh daripada kadar yang diterbitkan; semak ia",
            "Low match confidence — item dipadankan tetapi tidak dengan yakin",
            "Unit mismatch — unit tidak sepadan dengan jadual kadar; sahkan unit",
            "Estimate — harga ialah anggaran model, bukan kadar firmly",
            "Derived quantity — kuantiti berasal daripada lukisan; sahkan ukuran",
          ],
        },
        {
          n: 5,
          title: "Rekod override manual anda",
          body: "Apabila anda menukar harga atau menyelesaikan satu flag, perubahan itu direkod dalam jejak audit bagi item tersebut. Anda sentiasa dapat melihat apa yang dicadangkan mesin dan apa yang anda putuskan.",
        },
        {
          n: 6,
          title: "Dengar taklimat strategi",
          body: "Taklimat Strategi Tapak ialah taklimat audio dalam Bahasa Melayu untuk tender ini khusus. Tekan Play briefing untuk mendengarnya. Gunakan Pause untuk berhenti di tengah dan Resume untuk sambung dari titik yang sama, dan buka Transcript jika anda lebih suka membaca.",
        },
      ],
      image: {
        src: "/guide/08-pipeline.png",
        alt: "Gladiah pemprosesan yang memaparkan semua peringkat dengan peratus kemajuan langsung dan masa berlalu",
        caption:
          "Setiap peringkat kelihatan semasa ia berjalan. Jika satu peringkat gagal, di sinilah anda nampak yang mana.",
      },
    },
    {
      id: "credits",
      kicker: "Bahagian 5",
      title: "Kredit, percubaan semula dan apa yang perlu diingat",
      intro:
        "Cara sistem bayaran berfungsi, dan perkara yang akan menjimatkan anda daripada satu kesilapan yang mahal.",
      steps: [
        {
          n: 1,
          title: "Kredit tidak pernah luput",
          body: "Kredit yang anda beli kekal dalam dompet. Jika anda menambah nilai dalam bulan yang sibuk, kredit itu masih ada apabila tender masuk.",
        },
        {
          n: 2,
          title: "Tambah nilai menambah kepada baki anda",
          body: "Tambah nilai dalam jumlah tetap — RM10, RM20, RM30, RM50 atau RM100, pada 1 kredit = RM1. Tambah nilai menambah kepada apa yang anda sudah ada; ia tidak menggantikannya. Baki anda mesti sekurang-kurangnya 10 kredit untuk memproses tender.",
        },
        {
          n: 3,
          title: "Satu percubaan semula percuma bagi setiap projek",
          body: "Jika satu larian gagal, projek anda mendapat satu percubaan semula percuma, yang digunakan secara automatik. Anda tidak dikenakan caj kali kedua bagi larian gagal yang sama.",
        },
        {
          n: 4,
          title: "Ekstraksi yang gagal dikembalikan semula",
          body: "Jika satu larian selesai tanpa baris BQ yang boleh digunakan, caj ditolak semula secara automatik dan larian itu ditandakan sebagai refunded. Anda tidak perlu memintanya kembali.",
        },
        {
          n: 5,
          title: "Tender yang lebih besar berharga lebih",
          body: "Kos berskala mengikut saiz dan kerumusan dokumen, bermula pada 10 kredit dan dibulatkan ke atas kepada 5 kredit penuh seterusnya, dengan tiada had siling. Angka tepat ditunjukkan sebelum anda bersetuju.",
        },
      ],
      callout: {
        tone: "warn",
        title: "Sebelum anda hantar: pemeriksaan yang menjadi tanggungjawab anda",
        body: "PERSIS menanda apa yang ia tidak yakini. Ia tidak dapat menyemak sama ada pembekal anda benar-benar menawarkan kadar itu, sama ada syarat-syarat tender dipenuhi, atau sama ada kuantiti terhasil sepadan dengan ukuran tapak anda. Sahkan kadar harga, dapatkan sebut harga, dan sahkan pematuhan tender sebelum apa-apa dihantar. Nama anda yang terdapat pada submission.",
      },
    },
  ],
};

export const GUIDE_COPI: Record<"en" | "ms", GuideCopy> = { en: EN, ms: MS };

export function getGuideCopy(lang?: string | null): GuideCopy {
  return lang === "ms" ? MS : EN;
}
