# TNGD web-acquiring — what you need to do

In plain terms: **you need to apply to Touch 'n Go to let PERSIS create payment
orders on your account.**

## Why

Right now the Touch 'n Go button on the wallet page shows a QR that the customer
must scan and then type an amount into their app. We want the amount on the
screen automatically — the customer scans and pays, nothing typed.

That needs TNGD to give PERSIS permission to create payment orders on your
merchant account, with the amount we choose. Those permissions don't exist yet.
They are not something I can create — TNGD issues them by hand after you apply.

## The two kinds of TNGD account

TNGD has two account types, and it matters which one you have:

| | Payment Link merchant | API partner (web acquiring) |
|---|---|---|
| Sign-up | self-serve, ~30 min, instant approval | application, TNGD reviews it |
| What you get | Merchant Dashboard, Business QR, one-time Payment Links you make by hand | **Credentials that let a server create orders** |
| Programmatic order creation | no | **yes** |

You already have the first kind (`biz.jpeg` shows the Business Account and
Business QR). We need the second one added on top of it.

**Important:** you do **not** need to rebuild anything or create a new business.
Same account, same QR — just the API access enabled.

## What to do

### Step 1 — generate the key pair (2 minutes)

```bash
cd ~/projects/persis
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out persis_tngd_private.pem
openssl rsa -pubout -in persis_tngd_private.pem -out persis_tngd_public.pem
```

You will send TNGD `persis_tngd_public.pem`. **Keep `persis_tngd_private.pem`
private** — it becomes a secret in the app. Never email it, never commit it.

### Step 2 — apply

Open this in your browser:

https://tngdigitalbizhelp.zendesk.com/hc/en-my/requests/new?ticket_form_id=59240529886361

That is the web-acquiring request form that the official TNGD WooCommerce plugin
sends merchants to. If that link does not work, use the general support portal:

https://merchantsupport.tngdigital.com.my/hc/en-us/requests/new

(Paste the message below into the ticket. If the form only gives you a subject
and a description, that is fine.)

### Step 3 — paste this message

> **Subject:** Enable web acquiring (alipayplus.acquiring) on our existing merchant account
>
> Hello,
>
> We are an existing TNG merchant and would like to enable **web acquiring**
> (the `alipayplus.acquiring.*` API) on our existing merchant account. We
> already have our Business Account and Business QR registered with you.
>
> What we need to integrate: a server-side order-creation endpoint so our web
> application can create a payment order with the amount preset by us and send
> the customer to the TNG cashier page to pay it. The customer should not have to
> key in an amount.
>
> We would like to start in sandbox and move to production once the flow is
> tested.
>
> Could you please issue us:
>
> 1. Client ID
> 2. Client Secret
> 3. Merchant ID
> 4. Product Code
> 5. TNGD public key (for verifying your responses and notifications)
> 6. Production API base URL
> 7. The notification URL to register for our callback
> 8. MCC (we understand it is not sent in the order request body, but please
>    confirm the value for our records)
>
> We generate our own RSA key pair and will send you the public key for you to
> register against our merchant account — please confirm the format and the
> registration route you need.
>
> Details:
> - Merchant business: PERSIS (tender analysis and pricing software, B2B SaaS)
> - Integration: website checkout, system sets the amount, no mini program
> - Environment: sandbox first, then production
> - Callback URL to register: https://www.persis.my/api/payments/tngd/notify
> - Technical contact: izatjb@gmail.com
>
> Separately: could you confirm whether our account is entitled to create
> one-time Payment Links via an API rather than only through the Merchant
> Dashboard? We prefer the order-creation API above, but any programmatic route
> to a per-order cashier page would help.
>
> Thank you.

### Step 4 — attach the public key

Attach `persis_tngd_public.pem` to the ticket (or paste its contents). Not the
private key.

### Step 5 — hand the credentials over

When TNGD replies, send me the six values. They go into `var.json` and into the
Railway service's variables:

```
TNGD_ENV=production          # sandbox while testing
TNGD_API_BASE=https://api.tngdigital.com.my
TNGD_CLIENT_ID=...
TNGD_CLIENT_SECRET=...
TNGD_MERCHANT_ID=...
TNGD_PRODUCT_CODE=...
TNGD_PRIVATE_KEY=<the private PEM>
TNGD_PUBLIC_KEY=<TNGD's public key>
```

I can add these to Railway myself if you give me the values, or you can paste
them into the Railway dashboard directly.

## What happens after

Nothing needs to be coded. The moment the variables exist:

1. The wallet reports `paymentMethods.tngd = true`.
2. **Every Touch 'n Go button switches automatically** from the old QR page to
   the TNG cashier page — the amount is shown on TNG's own page, the customer
   pays, and types nothing.
3. TNGD calls back to `https://www.persis.my/api/payments/tngd/notify`; we
   verify it, credit the wallet exactly once, and the customer is sent back to
   the wallet.

The code is already written, tested and deployed:

- `lib/services/tngd.ts` — signing, order create, order query
- `lib/services/payment.ts` — the `tngd` checkout branch
- `app/api/payments/tngd/notify` and `.../return`
- `scripts/check-tngd.ts` — offline signing/verification assertions
- `scripts/check-tngd-e2e.ts` — 19/19 against a local fake TNGD

To prove it against the real sandbox once the credentials land:

```bash
cd ~/projects/persis/repo
node node_modules/tsx/dist/cli.mjs scripts/check-tngd-e2e.ts
node node_modules/tsx/dist/cli.mjs scripts/check-tngd.ts
```

## If TNGD pushes you toward the Mini Program route

Only if they do. That path requires building a Mini Program, submitting it for
review, and IP whitelisting for settlement — a much larger project. We do not
need it: web acquiring gives the same cashier page without any of that. Say so
and I will write up why.

## If you would rather not wait for TNGD

Two alternatives, for the record:

- **A bank with a merchant DuitNow QR API** — Maybank, Public Bank and CIMB all
  offer this. Same outcome: the bank issues the per-order QR. Usually a faster
  application than TNGD's web-acquiring project.
- **A third-party gateway** — the qrautopay you showed me. It works, but it is a
  third party, which you ruled out.

## One caveat worth knowing

The TNGD cashier page carries the transaction id, so payments match exactly.
The current QR page has no transaction id — it is matched by amount and payer
name, with oldest-first as the fallback. In the rare case of two customers
paying the same amount in reverse order on the old page, the credits can land
on the wrong customer. The TNGD rail removes that risk entirely.
