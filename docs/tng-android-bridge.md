# Touch 'n Go QR — Android notification bridge setup

This page explains the one piece of this feature that lives **outside** the
server: an Android phone that watches for Touch 'n Go eWallet "payment
received" notifications and forwards their text to PERSIS.

There is no third-party gateway in this path. PERSIS builds the DuitNow QR
itself, the money arrives in the PERSIS merchant account, and the phone is only
a **notification reader** that tells the server an amount has landed.

---

## How the pieces fit

```
customer's phone                    your Android phone              PERSIS
─────────────────                   ──────────────────              ──────
opens /wallet/tng
  scans the QR  ──────────────────► money arrives in the
                                    TNG merchant account
                                        │
                                        ▼
                                    TNG posts a notification
                                    "You received RM 9.75…"
                                        │
                                    MacroDroid reads it  ──────► POST /api/payments/notify
                                                                  x-notify-key: <secret>
                                                                  { "text": "…" }
                                                                        │
                                                                  unique amount matched
                                                                  → credits granted
```

The checkout screen polls `/api/payments/verify` and flips to "Payment
received" as soon as the server has matched the transfer. Nothing on the
customer's screen can confirm a payment on its own — that is deliberate, since
an arriving amount is not proof of anything until the server has seen it.

---

## The amount is the listed price — there is NO discount

The customer pays **exactly** the listed price:

| | |
|---|---|
| Top-up price | RM 10.00 |
| **Total to pay** | **RM 10.00** |
| Credits received | 10 |

This changed on 17 Dec 2026. The rail used to shave a random 1–99 sen off to
make each open checkout's payable amount unique, which was how the
amount-only notification could be matched to one order. The user asked for the
original amount on all rails, so the discount is gone.

**How matching works now.** A real TNG eWallet notification reads:

```
You received RM 50.00 from JOHN DOE
```

It carries the amount and the payer's NAME — no order reference, no transaction
id. So the bridge matches in this order:

1. **Reference** — the order reference appearing verbatim in the text. The
   strongest signal; used whenever the notification carries one.
2. **Amount + payer's name** — the amount matches AND the payer's name matches
   the account holder's name on that order. This disambiguates two customers
   topping up the same amount at the same time.
3. **Amount + oldest first** — the amount matches and either it is the only open
   order for that amount, or several are and the one opened earliest is taken.

**The residual risk is real and worth stating plainly.** Step 3 is a FIFO
tie-break, so if two customers open the same amount and pay in the reverse
order, the credits can land on the wrong customer. Every grant is written to
`credit_ledger` against the payment id, so a mis-credit is visible and
reversible in the audit trail — but it is a mis-credit.

This is precisely why the **TNGD cashier rail is the better home for this
feature**: its page carries the transaction id, so the match is exact and none
of this applies. Use the cashier rail when the TNGD credentials are available.

Each checkout is held open for 10 minutes and then released automatically.

## The QR is STATIC, and the customer types the amount

This is the single most important thing on this page, and it was established by
scanning real payloads against the live account.

The QR carries **no amount**. It is a static DuitNow QR (point-of-initiation
`11`) pointing at the registered business account. On the checkout screen the
customer:

1. scans the QR,
2. sees the account resolve normally,
3. **types the exact amount** shown on screen,
4. confirms.

**Do not "improve" this by encoding the amount into the QR.** A dynamic
payload (point-of-initiation `12`, amount in tag 54) is rejected outright by
both Touch 'n Go and MAE against this account — the wallet shows *"unable to
verify account number"* and the customer cannot proceed. Measured variants:

| Payload | Result |
|---|---|
| static, no amount (original QR) | account resolves |
| static `11` + amount | account resolves, **amount ignored** |
| static `11` + amount + tag 62 | account resolves, **amount ignored** |
| dynamic `12` + amount | **rejected — "unable to verify account number"** |
| dynamic `12` + amount + tag 62 | **rejected — "unable to verify account number"** |

So the mode flag, not the amount or the reference block, is what breaks it. The
builders default to static and `scripts/check-duitnow-payload.ts` asserts it; a
dynamic QR is still available behind an explicit `encodeAmount: true` for a
merchant account that accepts one.

The consequence for matching is minor: since the QR carries no amount anyway,
the customer types the figure shown on screen, and the notification bridge
matches on exactly that figure (plus the payer's name when the notification
carries one). See "The amount is the listed price" above.

### The payload we emit IS the registered QR

In static mode the generated payload is **byte-identical** to the merchant's
own registered DuitNow QR — same 130 bytes, same CRC. `buildDuitNowPayload`
does not rebuild the QR; it returns the registered one unchanged.

That matters for diagnosing wallet behaviour: if a wallet rejects our QR, it
is rejecting the *registered* QR, so the cause is the account or the acquirer,
never our payload. `scripts/check-duitnow-payload.ts` asserts this equality.

### Not every banking app can pay this account

Measured on the live account:

| App | Result |
|---|---|
| Touch 'n Go eWallet | resolves the account, payment proceeds |
| MAE (Maybank) | **"unable to verify account number"** |

This is an interoperability limit of the acquirer, not of PERSIS. DuitNow QR
is meant to be interoperable, but a TNG-issued *Business* QR is not universally
accepted as a payment destination by other institutions' apps. The registered
QR carries acquirer `890053` (Touch 'n Go eWallet) with QR id
`MDN16852238874812286`.

Tell customers up front that **Touch 'n Go eWallet is the supported app for
this payment method**, and offer FPX as the alternative for anyone who does not
use TNG. Do not describe it as "any banking app that supports DuitNow" — that
is not true for this account.

Touch 'n Go's own help centre lists the QR types it does not support, which
includes **dynamic QR codes** — independent confirmation that the static QR is
the right shape to use here:
<https://support.tngdigital.com.my/hc/en-my/articles/1500003185462>

---

## What you need

1. An Android phone that will stay on and online, signed in to the Touch 'n Go
   eWallet account that receives the merchant payments.
2. **MacroDroid** (free on the Play Store — the free tier allows 5 macros, and
   this needs one).
3. The `PAYMENT_NOTIFY_SECRET` value set on Railway, and the same value typed
   into the macro.

---

## Step 1 — set the shared secret on Railway

On Railway → your service → Variables, add:

```
PAYMENT_NOTIFY_SECRET = <a long random string>
```

Generate one locally and paste the value in:

```bash
openssl rand -hex 32
```

This secret is the **only** thing protecting the endpoint, so treat it like a
password: it is what proves a request came from your phone and not from anyone
who finds the URL.

If you would rather not paste it into a UI, set it from the CLI so it never
enters your shell history:

```bash
openssl rand -hex 32 | railway variable set --stdin PAYMENT_NOTIFY_SECRET
```

Then note the value down — you need it again in step 3. Redeploy after setting
it.

---

## Step 2 — confirm the package name

The macro filters notifications by app package. Touch 'n Go eWallet's package
is normally:

```
my.com.tngdigital.ewallet
```

To confirm it on the phone: long-press the TNG app icon → **App info** → the
package name is listed near the bottom of that screen. Use whatever that screen
shows if it differs.

---

## Step 3 — create the MacroDroid macro

Open MacroDroid → **Add Macro**.

### Trigger

**Notifications** → **Notification Received**

- **Application**: select *Touch 'n Go eWallet*
- **Contains text** (if offered): leave blank — TNG changes its wording, and
  the amount is what matters. If you want to narrow it, `received` is a safe
  word.

### Action 1 — HTTP Request

**Actions** → **Connectivity** → **HTTP Request**

| Field | Value |
|---|---|
| Method | `POST` |
| URL | `https://persis.my/api/payments/notify` |
| Content type | `application/json` |
| Body | see below |

Body — MacroDroid uses magic text to insert the notification text:

```json
[{"text": "{notification_text}"}]
```

Insert `{notification_text}` from the magic-text picker (the `…` button next to
the field); do not type that token by hand.

**Headers** — add one:

| Header | Value |
|---|---|
| `x-notify-key` | your `PAYMENT_NOTIFY_SECRET` |

Set **Timeout** to 30000 ms and leave *Block next actions if this fails*
unchecked — a failed forward should not stack up.

### Action 2 (optional) — local log

Add **Actions** → **Variables** → *Set variable* (or *Write to file*) recording
`{notification_text}` and the HTTP response, so you can tell a forwarding
problem from a matching problem. Without this, a silent failure is invisible.

### Save

Name it something like `PERSIS TNG bridge` and enable it.

---

## Step 4 — prove it works

### 4a. Check the endpoint is alive

A request with **no** key must be refused. This proves the endpoint is deployed
and the header is the thing being checked:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  https://persis.my/api/payments/notify \
  -H 'Content-Type: application/json' \
  -d '{"text":"You received RM 9.75 from TEST"}'
```

Expect **401**. If you get `503` with `DISABLED`, `PAYMENT_NOTIFY_SECRET` is
not set. If you get `404`, the deploy does not include the route.

### 4b. Send a correctly-signed request with no open checkout

```bash
curl -s -X POST https://persis.my/api/payments/notify \
  -H 'Content-Type: application/json' \
  -H "x-notify-key: $(printf '%s' "$PAYMENT_NOTIFY_SECRET")" \
  -d '{"text":"You received RM 9.75 from TEST","packageName":"my.com.tngdigital.ewallet"}'
```

Expect `{"ok":true,"data":{"matched":false,"note":"no_pending_match"}}` with
HTTP 202 — the endpoint accepted it and correctly found nothing to match.

### 4c. Real end-to-end test

1. Open `/wallet` and choose **Touch 'n Go** on the RM 10 top-up.
2. Note the exact amount on screen (e.g. RM 9.75).
3. Scan the QR and transfer that exact amount from the TNG eWallet on the
   **same phone** the macro runs on.
4. Within a few seconds the checkout screen should switch to "Payment
   received", and the credits should appear in the wallet.

If the transfer arrives but the screen never updates, work through the checks
below.

---

## Step 5 — macOS access keeps the phone reachable

MacroDroid cannot see notifications while the phone is asleep. To keep the
bridge reliable:

- **Settings → Apps → MacroDroid → Battery → Unrestricted.**
- **Settings → Apps → Touch 'n Go eWallet → Battery → Unrestricted** (a
  paused app does not post its notification).
- Turn **off** battery optimisation for both if the phone offers a separate
  toggle.
- Keep the phone on charge and on Wi-Fi, and disable "restrict background data"
  for MacroDroid.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `503 DISABLED` | `PAYMENT_NOTIFY_SECRET` not set on Railway | Set it, redeploy |
| `401 UNAUTHENTICATED` | `x-notify-key` missing or wrong | Re-paste the exact secret; watch for a trailing space |
| `429 RATE_LIMITED` | More than 60 forwards a minute from one IP | Only expected under abuse — check the macro is not looping |
| `note: "no_pending_match"` | The amount does not equal any open checkout's amount | The customer transferred the wrong amount, or the checkout expired |
| `note: "ambiguous_match"` | Two open checkouts share an amount | Should not happen — the allocator prevents it. Report it if it does |
| `note: "matched_by_reference"` | The QR reference appeared in the notification text | Normal and the strongest match |
| Credits granted twice | Impossible by design — matching is idempotent per payment | If seen, it is a bug: capture the payment id |

The server writes every forwarded notification to `payment_notifications`,
whether or not it matched. After any unclear result, that collection is the
place to look: it stores the raw text, the amounts extracted from it, and
whether a payment was matched.

---

## Honest limitations

- **An arriving amount is not cryptographic proof.** Anyone who knows the
  merchant's DuitNow ID could send money, and the server would credit whichever
  order that amount belongs to. That is acceptable because the money genuinely
  arrives — but it is not the same guarantee as a signed gateway callback.
- **The merchant name the customer sees** comes from the registered DuitNow QR,
  not from PERSIS. Make sure the registered name is one customers will recognise
  so they do not abandon the payment.
- **The phone is a single point of failure.** If it is off, out of battery or
  loses data, payments still arrive in the merchant account but stop being
  credited automatically. That is recoverable — the money is real and the
  notifications can be reconciled by hand — but it is not automatic. Check the
  bridge is healthy before relying on it during a busy period.
- **This is not an official Touch 'n Go integration.** It reads notifications
  the app posts on your own device. It is not affiliated with or endorsed by TNG
  Digital Sdn Bhd or PayNet.
