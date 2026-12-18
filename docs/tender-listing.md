# The public tender listing

`/tenders` — a public, searchable page of open Malaysian government tenders
sourced from JKR (KKR) and MyProcurement. No login.

This is the page the contractor campaign points at. It exists so the email can
promise something real: before it existed, the only copy of the tender data was
a CSV outside the application.

## How the data flows

```
scrape_kkr.py  ─┐
                ├─→ update_tenders.py ─→ out/tenders_kkr_myprocurement.json
scrape_myprocurement.py ─┘                        │
                                                  ▼
                                  POST /api/tenders/import  (x-import-key)
                                                  │
                                                  ▼
                                MongoDB `tenders`  ─→  /tenders
```

The page reads **MongoDB**, never the JSON file. A 677-row JSON parse per
request would be wasteful and you cannot sort or filter it in the database.

## Why the merge only has two sources

`update_tenders.py` merges **JKR and MyProcurement only**. ePerolehan, Prolintas
and JDN still have working scrapers and still write their own output files, but
their rows are deliberately excluded (`EXCLUDED_SOURCES` in the script records
why). Add them back by adding an entry to `SOURCES` — the merge is generic.

## Refreshing it

The page is only as good as its last import. A stale listing is worse than no
listing, because it advertises tenders a contractor can no longer bid on.

### Manually, end to end

```bash
cd ~/projects/persis/myprocurement
/usr/bin/python3 update_tenders.py --min-days 3     # scrape + merge (~15 min)
```

Then tell the app to load it:

```bash
SECRET=$(railway variables --json | python3 -c 'import json,sys;print(json.load(sys.stdin)["TENDERS_IMPORT_SECRET"])')
curl -X POST https://persis.my/api/tenders/import -H "x-import-key: $SECRET"
```

The response reports what happened, e.g.

```json
{"read":677,"kept":676,"skipped":1,"importedAt":"...","cutoffDate":"2026-12-21"}
```

### On a schedule

The scrape must run **where the scrapers live** (it needs the Python environment
and the `out/` directory), so a Railway cron cannot do it. Run it locally or on
any always-on box:

```cron
# every day at 05:30 — refresh the tenders before the working day
30 5 * * * cd ~/projects/persis/myprocurement && /usr/bin/python3 update_tenders.py --min-days 3 >> /tmp/tenders_scrape.log 2>&1 && SECRET=$(cat ~/.persis_tenders_key) && curl -s -X POST https://persis.my/api/tenders/import -H "x-import-key: $SECRET" >> /tmp/tenders_scrape.log 2>&1
```

Keep the secret in a file with `chmod 600`, not in the crontab line itself.

## What the import guarantees

- **Idempotent.** Upsert on `(source, noTender)` — a unique index in `lib/db.ts`
  enforces it. Running the import twice changes nothing.
- **Self-cleaning.** Rows whose `closingDateIso` is in the past are deleted on
  every import, so a tender that expired upstream disappears here too.
- **Fail-safe.** `listTenders`, `tenderFacets` and `tenderStats` all catch and
  return empty, so a database problem shows an empty page rather than a 500.

## The page

`app/tenders/page.tsx` renders per request (`force-dynamic`) so the
closing-date filter always uses today's date.

Search matches `projectName`, `agency`, `ministry` and `noTender`
case-insensitively. The query is regex-escaped before use.

Filters: category (from `kategori`), CIDB grade (matches `G5` inside
`"G5, G6, G7"` without matching `G50`), and a highest-value sort.

`app/tenders/[source]/[no]/page.tsx` shows one tender in full, with a link back
to the official portal. `notFound()` on an unknown id.

## The motion, and why it is shaped this way

**The ticker** (`components/tenders/tender-ticker.tsx`) is one line scrolling
right to left across the top, showing tenders closing within 21 days.

- pauses on hover **and** on keyboard focus, plus a visible pause button
  (WCAG 2.2.2 asks for a pause mechanism on moving content);
- honours `prefers-reduced-motion` by not animating at all;
- is `aria-hidden` — it duplicates what the list already shows, and a screen
  reader announcing a scrolling list is noise;
- fades at both edges via a CSS mask, so text is never chopped mid-word.

**The carousel** (`components/tenders/featured-carousel.tsx`) shows one tender
at a time in a large panel.

- **It does not auto-advance on load.** Auto-rotation reliably means nobody
  reads past the first slide, and this panel exists to make someone read a real
  tender.
- "Auto" is an explicit toggle. Turning it on starts a 7-second rotation that
  **stops permanently** the moment the user clicks prev/next/dots or turns it
  off — a rotation that fights the reader is worse than none.
- A progress bar under the panel shows the current slide's remaining time, so
  the movement is never a surprise.
- Only the active slide is in the accessibility tree.

## Caveats

- **`gred_cidb` is 25% overall but ~98% on the rows that matter** — every
  `Kerja` (works) tender and every JKR row. Grade does not apply to `Bekalan`
  or `Perkhidmatan`, so a blank there is correct, not missing.
- **`bidang` speaks two code systems.** `Kerja` rows carry CIDB codes
  (`CE20, CE21`); the rest carry ePerolehan numeric codes (`210105`). They are
  not joinable to each other, so contractor-to-tender matching only works
  properly for works tenders.
- **The listing is not a complete record of what is open.** It reflects what the
  two portals published at scrape time.
- **Attribution.** The page states plainly that PERSIS is not affiliated with,
  endorsed by, or acting for CIDB, JKR or any government agency, and links to
  the official portal for verification.
