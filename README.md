# PERSIS — Tender Analysis & Pricing Intelligence Platform

PERSIS is a B2B SaaS platform for Malaysian contractors: upload a tender document once, and
PERSIS extracts structured requirements, generates a Bill of Quantities (BOQ), matches prices
from contractor and benchmark sources, flags items that need human review, and gives you a
transparent commercial starting point for tender preparation.

## Tech stack

- **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS 4, shadcn-style UI primitives, dark/light themes
- **Backend:** Next.js Route Handlers (REST), TypeScript, layered service architecture
- **Database:** MongoDB (`mongodb` driver), indexed collections, audit-friendly structures
- **Auth:** NextAuth v5 — email/password only (bcrypt), JWT sessions, RBAC
- **Payments:** CHIP Collect hosted checkout (FPX) behind a swappable provider interface; PayHalal and the DuitNow bridge remain for history. HMAC/signature-verified callbacks.
- **Processing:** asynchronous in-process pipeline runner with live stage polling (swap for BullMQ/Redis at scale)

## Architecture

```
app/                    UI + API route handlers (thin)
  (app)/                Protected app: dashboard, projects, pricing review, settings
  api/                  REST endpoints (auth, projects, documents, processing, pricing, payments)
components/             Reusable UI (shadcn-style primitives, app shell, theme)
lib/
  domain/               Types + pricing engine (normalisation, matching, waterfall, hybrid strategies)
  services/             Business services: extraction, pipeline runner, pricing, payments
  db.ts                 MongoDB connection + index bootstrap
  auth-helpers.ts       requireUser / requireOwnedProject (server-side ownership enforcement)
  audit.ts              Append-only audit log writer
scripts/seed.ts         Seed benchmarks, demo user, contractor price library
```

Swappable seams (per spec §17): pricing strategies (`lib/domain/pricing/hybrid.ts`),
benchmark providers (`benchmark_prices` collection), payment provider (`lib/services/payment.ts`),
document extraction (`lib/services/extraction.ts`).

## Landing pages

The marketing page at `/` is admin-switchable between several **variants**. Each variant is a
code-defined component, registered in `components/landing/registry.ts`. An admin picks the live
one under **Admin → Landing Pages**; the choice is stored in the `settings` collection (id
`landing`) and audited.

- `/` renders the active variant (`force-dynamic`, so switching needs no redeploy).
- `/lp/<slug>` serves any variant directly — for ad campaigns, and for previewing a variant before
  activating it. These pages are `noindex` so they don't compete with `/` in search.

**Adding a variant:** create `components/landing/variants/<name>.tsx` (compose the blocks from
`components/landing/sections.tsx`, wrap in `LandingShell`), import it in `registry.ts` and add an
entry with a `slug`, `name`, `description`, `<title>`, meta description and `Component`. Deploy,
and it appears in the admin switcher. Package prices on landing pages come from `lib/packages.ts`
— the same source the billing service and settings page use, so they cannot drift.

## Setup

```bash
cp .env.example .env.local   # fill in values (see below)
npm install
npx tsx scripts/seed.ts      # optional demo data
npm run dev                  # http://localhost:3000
```

### Required environment variables

| Var | Purpose |
|---|---|
| `NEXTAUTH_SECRET` | JWT/session secret (32+ chars) |
| `MONGODB_URI` / `MONGODB_DB` | MongoDB connection |
| `TNG_WEBHOOK_SECRET` | HMAC secret for payment webhooks |
| `PRICE_OFF_BENCHMARK_THRESHOLD_PCT` | Off-benchmark flag threshold (default 25) |
| `PRICE_MATCH_CONFIDENCE_THRESHOLD` | Low-confidence flag threshold (default 0.6) |
| `PRICE_HYBRID_STRATEGY` | `weighted_average` or `benchmark_anchored` |
| `TNG_MOCK_AUTO_VERIFY` | Dev convenience for mock payment verification |
| `RESEND_API_KEY` | Transactional email (password reset, receipts, welcome). Without it, emails are logged server-side only |
| `EMAIL_FROM` | Verified sender, e.g. `PERSIS <noreply@persis.my>` (defaults to Resend onboarding address for testing) |
| `LLM_BASE_URL` | The LLM gateway base URL (OpenAI-compatible), e.g. `https://serveras.click/v1` |
| `LLM_MODEL_IDS` | Comma-separated model ids in failover order: `ModelID01,ModelID02,…` |
| `LLM_API_KEY` | Seed key for the gateway. The live key is an admin-settable value in Mongo (Admin → LLM Settings); this seeds it on first boot |
| `GEMINI_API_KEY` | Google Gemini key — used only for the strategy-briefing TTS, not the LLM gateway |

### The LLM gateway

PERSIS talks to **one** OpenAI-compatible gateway with **one** API key and **many**
model ids. The model ids form the failover chain:

```
LLM_MODEL_IDS=asai/minimax-m3.1-flash
   └─ ModelID01 serves everything
```

A single model is the current, deliberate configuration while cost per project
is being established: one agent at a time means one model to account for, so a
cost figure cannot be confounded by a failover happening mid-project. Adding
models back is a comma-separated list away, and the chain, the admin screen and
the price table all follow it.

- The **base URL** and the **model ids** are Railway variables. Adding or removing a
  model is a variable change plus a redeploy.
- The **API key** is the one piece an admin can rotate at runtime, under
  **Admin → LLM Settings**. It is stored on the `settings` doc (id `llm`) and seeded
  from `LLM_API_KEY` on first boot.
- The **"Test connection"** button pings every model in the chain and shows one row
  per model: status, input/output/cached token counts and latency. A model that is
  down does not stop the others from being tested.
- Which models can read images (needed for OCR and for reading drawing sheets) comes
  from the gateway's own `input_modalities` metadata, read during the price sync.
- An admin can take a model **out of rotation** from the same screen — that state is
  saved in Mongo (`disabledModels`), so it takes effect without a redeploy.

### Demo credentials (after seeding)

- Email: `demo@persis.my` · Password: `Demo1234`

## How PERSIS is sold

There are **no subscriptions, plans or tiers, and nothing expires**. Access is
pay-as-you-go against a prepaid wallet:

- **1 credit = RM 1.** Every account starts with a balance of **0**.
- **One complimentary tender credit** (worth **10 credits**) is bundled with every
  registration — a single free tender. It applies only to a *true PDF of up to
  20 pages*; a project is otherwise charged to the wallet.
- **A project costs the size-derived estimate, floored at 10 credits and rounded
  up to the next whole 5 credits, with no ceiling.** A 21.4-credit estimate is
  charged as 25 credits; 37 becomes 40. When the comp credit applies, it covers
  up to 10 credits of the charge and the rest comes from the wallet (the
  "shortfall").
- **A balance of at least 10 credits is required to process a tender.**
- **Top-ups:** RM 10 / 20 / 30 / 50 / 100 → 10 / 20 / 30 / 50 / 100 credits.

`lib/packages.ts` is the single source of truth (money in sen) and is used by
the pipeline, the settings page and the landing pages alike. The charge is
computed and applied in `app/api/projects/[id]/process/route.ts`; the comp
credit lives in the `comp_credits` collection (one document per account, so a
new account's ledger balance stays 0) and is consumed atomically only after the
wallet portion has been deducted. `scripts/check-pricing.ts` asserts the floor,
the rounding, the split and the denominations.

**Processing cost is quoted in credits, not ringgit.** A charge is a whole
multiple of 5 credits, so the customer sees "25 credits", not "RM 21.40".

### Published rate schedules (the QSO library)

The Malaysian rate schedules published at `quantitysurveyoronline.com.my` are
published as **images** — long PNG tables, not text or spreadsheets. PERSIS
reads them with the vision model and loads the rows into the benchmark library,
so the pricing engine matches against current published rates.

- **Reading:** `lib/services/qso-rates.ts`. The page is fetched, the table
  image is sliced into overlapping strips (each upscaled 2x for legibility),
  and each strip is read by the vision model into structured rows. Strips
  overlap deliberately: a row on a seam is read twice and the duplicate is
  dropped, because losing a row at a seam is far worse than reading one twice.
  Slicing uses `lib/services/png-slice.ts` (pngjs, pure JS) — `sharp` is
  deliberately avoided because its ESM entry uses import attributes that
  Node 18 cannot parse.
- **Shapes:** the schedules publish a min–max *range* ("RM80.00 - RM100.00")
  and a day-rate/month-rate *pair* ("RM550.00 / RM8,300.00"). These are
  different things and are handled differently — a pair keeps the day rate,
  never the midpoint. "Ditto" rows and sub-rows inherit their parent
  description, so every benchmark row is self-contained.
- **Writing:** `lib/services/price-refresh.ts` writes the rows as
  `benchmark_prices` documents (source `QSO`), upserted on
  (source, sourceRef, section, sourceItemNo) so a re-run updates rates in
  place instead of piling up duplicates. A range is stored as its midpoint,
  because a benchmark needs one number to price against.
- **Schedule:** a weekly in-process timer, started from the Node-bundled
  `/api/health` route (`lib/services/price-refresh-scheduler.ts`). The first
  run waits ten minutes after boot, so a restarting container does not burn
  vision quota.
- **Manual:** `POST /api/admin/price-refresh` with `{ "run": true }`, and the
  panel under **Admin → Agency Price Lists** which also shows when the library
  was last refreshed.
- **Offline checks:** `npx tsx scripts/check-qso-rates.ts` asserts the rate
  shapes, the unit cleanup, the "Ditto" inheritance and the sub-row parenting.
- **One-off import:** `npx tsx scripts/import-qso-rates.ts [--dry-run]`.

Six schedules are read. The seventh URL supplied
(`construction-rates-calculation-sheets`) is **members-only** on the
publisher's site (`data-membership-required="1"`; it 404s anonymously and
redirects to a member login), so it is ignored — reading it would need a paid
subscription.

### Costs & margin (admins)

**What it answers:** for every project — how many tokens the AI burned, what
that cost in USD and ringgit, and what the customer actually paid.

**Who can see it:** any admin (`requireCostAccess()` / `canViewCosts()`).
Partners asked for admins, not just the super admin, so the `SUPER_ADMIN`
variable no longer gates this data — it still identifies a super admin for
other purposes. Non-admins are refused. Both pages are server-guarded, so the
check happens before any client code is sent.

**Two numbers people confuse, which this page keeps apart:**

- **Cost** = provider-reported USD × the USD→MYR rate in force when the job
  ran. A currency conversion, nothing more.
- **Price** = what was charged. The `creditMultiplier` (18.37) is the *markup*,
  not a cost conversion. Folding it into the cost column would restate the
  selling price as an expense and turn a healthy margin into a fake loss.

**Unknown cost is never reported as profit.** If the gateway omits the token
counts, the row is marked *cost unknown* and excluded from margin — it is not
silently counted as free. Projects charged before usage capture existed fall in
this bucket, so `revenueWithoutCostMyr` tells the super admin exactly how much
money has no cost evidence behind it.

**Unbilled AI is separated** as platform overhead: admin runs, complimentary
credits and free retries consume real money with no matching revenue. Those
jobs are excluded from customer margin so the economics stay clean.

Files: `lib/services/cost-report.ts` (the arithmetic),
`app/api/admin/costs/route.ts`, `app/(app)/admin/costs/page.tsx`, and
`scripts/check-cost-report.ts` (offline assertions on the totals).

### Payments (development)

The mock Touch 'n Go provider implements the full lifecycle
(initiate → QR → paid → server-side verify → subscription activated). In development,
the payment modal includes a simulated wallet scan; production integrations implement the
same `PaymentProvider` interface with real TNGD merchant credentials. Webhooks are
HMAC-SHA256 verified at `POST /api/payments/webhook`.

## Security model

- Every protected API route calls `requireUser()`; project-scoped routes additionally call
  `requireOwnedProject()` so users can never reach another user's data by guessing IDs.
- Manual price overrides are optimistic-locked (`version`) and written to `audit_logs`.
- Uploads are validated for MIME type, extension, and size; auth/payment endpoints are rate-limited.
- Password reset tokens are stored hashed and expire after 1 hour.
- Secrets live only in environment variables.

## Deployment

```bash
npm run build
npm start
```

Requires a reachable MongoDB (Atlas or self-hosted). Set all env vars, run the seed script
once if you want sample data, and point your payment gateway webhook to `/api/payments/webhook`.

## Notes on data

Benchmark entries shipped via `scripts/seed.ts` are **clearly marked sample data**
(`isSeedSample: true`) to exercise the engine. Integrate licensed JKR/CIDB datasets in
production — PERSIS never fabricates prices when data is unavailable; items without a
match are flagged `missing_price` for human review.

## Reading drawings (drawing intelligence)

Tender sets bundle structural and architectural sheets that carry no text layer.
Those pages are classified first, then read at 300 DPI crop-by-crop, and the
quantities printed on them join the BOQ with provenance.

Pipeline position and flow:

```
text_extraction
  -> drawing_extraction   classify every page locally (no tokens),
                          vision-classify candidates from a thumbnail,
                          read each drawing sheet as crops at 300 DPI,
                          convert schedule rows + take off printed dimensions
tender_info_extraction ...
```

- Classification: `lib/services/drawings/classify.ts` (geometry prefilter) +
  `page-classifier.ts` (one small vision call per candidate page). Photos,
  forms, ruled checklists and prose never reach the tile stage.
- Reading: `lib/services/drawings/extract.ts`. Each sheet is read as a title
  block, a header strip, a schedule band when the page has a ruled table, and a
  grid of overlapping tiles. Crops that are blank (most corner tiles on a small
  drawing) are skipped for free.
- Two LLM passes per sheet: a vision pass that transcribes notes, marks,
  dimensions and schedule rows, and a text-only take-off pass
  (`DRAWING_DERIVE_PROMPT`) that computes quantities arithmetically from the
  printed figures ("15.800 m x 8.000 m = 126.400 m2").
- Rules: a quantity exists only if a number is printed on the sheet or the
  working is shown. Nothing is measured off pixels. Derived lines carry the
  formula, are flagged `drawing_derived`, and sit in the review queue until
  signed off. Printed schedule quantities are literal and need no flag.
- Provenance: every line stores `drawingRef` (page, drawing no, tile, basis,
  derivation, member mark). The pricing table links each line to a "view crop"
  PNG that re-renders the exact crop behind the number
  (`/api/projects/:id/drawings/:page/crop?tile=`).
- Merging (`lib/services/drawings/to-boq.ts`): a measured prose BOQ line always
  wins. A drawing line is appended only when the prose BOQ has no such item, or
  fills a quantity the prose schedule left empty. Numbers are never overwritten.
- Costs: one small call per page for classification plus one vision call per
  non-blank crop and two text calls per sheet. Limits are admin-tunable under
  Admin -> Settings -> Features (drawing sheets per tender, crops per sheet;
  defaults 8 and 8).
- Offline checks: `npx tsx scripts/check-drawings.ts` (34 checks over
  classification, crop planning, validation and merge rules).
- Harness: `npx tsx scripts/extract-drawings.ts <file.pdf> [--pages 12-15]`
  runs the exact production path on a local PDF and prints the BOQ rows it
  would insert, writing full JSON to `out/`.

## Importing benchmark prices (JKR JKH books)

Two-step importer for JKR Jadual Kadar Kerja PDF books:

```bash
# 1. Parse the PDF into JSON (requires: pip install pdfplumber)
python3 scripts/parse_jkh_pdf.py "JADUAL KADAR KERJA ELEKTRIK 2023.pdf" > jkh-elektrik-2023.json

# 2. Import into MongoDB with normalisation (idempotent upserts)
npx tsx scripts/import-benchmarks.ts jkh-elektrik-2023.json \
  --source JKR --ref "JKK Elektrik 2023" --date 2023-01-01 --replace

# Against production (Railway):
railway run npx tsx scripts/import-benchmarks.ts jkh-elektrik-2023.json \
  --source JKR --ref "JKK Elektrik 2023" --date 2023-01-01 --replace
```

Every record carries `source`, `sourceRef`, `sourceItemNo`, `section`, and
`effectiveDate` for full provenance in the pricing review UI. The parser skips
front matter automatically (override with a second arg: page count to skip).
