# TNGD web-acquiring application — ready to send

Two ways to reach TNGD. Use the **web acquiring** request (Option 1) — it is the
path that gives a server-side order endpoint, which is what PERSIS needs. The
Mini Program partner route (Option 2) is a much larger project and is NOT
needed.

---

## Option 1 (recommended) — web acquiring onboarding

**Submit this form:**
https://tngdigitalbizhelp.zendesk.com/hc/en-my/requests/new?ticket_form_id=59240529886361

If the form does not accept free text, email the address it gives you, or use
`https://merchantsupport.tngdigital.com.my/hc/en-us/requests/new`.

### Message to send

> **Subject:** Web acquiring (alipayplus.acquiring) enablement for our existing merchant account
>
> Hello,
>
> We are an existing TNG merchant and would like to enable **web acquiring**
> (the `alipayplus.acquiring.*` API) on our existing merchant account. We
> already have our Business Account and Business QR registered with you.
>
> **What we need to integrate:** a server-side order-creation endpoint so our
> web application can create a payment order with the amount preset by us, and
> have the customer redirected to the TNG cashier page to pay it. The customer
> should not have to key in an amount.
>
> We would like to start in **sandbox** and move to production once the flow is
> tested.
>
> **Could you please issue us:**
>
> 1. Client ID
> 2. Client Secret
> 3. Merchant ID
> 4. Product Code
> 5. TNGD public key (for verifying your responses and notifications)
> 6. Production API base URL
> 7. The notification URL registration for our callback
> 8. MCC (we understand this is not sent in the order request body, but please
>    confirm the value for our records)
>
> We generate our own RSA key pair and will send you the **public key** for
> you to register against our merchant account. Please let us know the
> required format and the registration route.
>
> **Details:**
> - Merchant business: PERSIS (tender analysis and pricing software, B2B SaaS)
> - Integration: website checkout, system sets the amount, no mini program
> - Environment: sandbox first, then production
> - Callback URL to register: `https://www.persis.my/api/payments/tngd/notify`
> - Technical contact: izatjb@gmail.com
>
> Thank you.
>
> Also, separately: could you confirm whether our account is currently
> entitled to create **one-time Payment Links** via an API rather than only
> through the Merchant Dashboard? We would prefer the order-creation API
> described above, but any programmatic route to a per-order cashier page would
> help.

### Generate the key pair before you send it

```bash
cd ~/projects/persis
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out persis_tngd_private.pem
openssl rsa -pubout -in persis_tngd_private.pem -out persis_tngd_public.pem
```

Send TNGD `persis_tngd_public.pem` only. Keep `persis_tngd_private.pem` — it
becomes `TNGD_PRIVATE_KEY` and must never be emailed or committed.

---

## Option 2 — Mini Program API partner

Only if TNGD pushes us here. It requires building a Mini Program, submitting it
for review, IP whitelisting for SFTP settlement, and a much longer timeline.
We do not need it: web acquiring gives the same cashier page without any of
that.

---

## What happens when the credentials arrive

Nothing needs to be coded. Add these to `var.json` and to the Railway
service's variables:

```
TNGD_ENV=production          # or sandbox while testing
TNGD_API_BASE=https://api.tngdigital.com.my
TNGD_CLIENT_ID=...
TNGD_CLIENT_SECRET=...
TNGD_MERCHANT_ID=...
TNGD_PRODUCT_CODE=...
TNGD_PRIVATE_KEY=<the private PEM>
TNGD_PUBLIC_KEY=<TNGD's public key>
```

Then:

1. `isTngdConfigured()` returns true and the live wallet reports
   `paymentMethods.tngd = true`.
2. The **Touch 'n Go** button switches from the old static-QR page to the TNG
   cashier page automatically. The customer sees the exact amount on TNG's own
   page, pays with the transaction id attached, and keys nothing.
3. TNGD calls our signed callback; we re-query TNGD, then credit the wallet
   exactly once.

The code is already written, tested and deployed:

- `lib/services/tngd.ts` — signing, order create, order query
- `lib/services/payment.ts` — the `tngd` checkout branch
- `app/api/payments/tngd/notify` and `.../return`
- `scripts/check-tngd-e2e.ts` — 19/19 passing against a local fake TNGD
- `scripts/check-tngd.ts` — offline signing/verification assertions

To prove it against the real sandbox once the credentials land:

```bash
cd ~/projects/persis/repo
node node_modules/tsx/dist/cli.mjs scripts/check-tngd-e2e.ts   # offline, no creds
# then point TNGD_API_BASE at the sandbox and run a real order through it
```
