# Touch 'n Go payments — removed 17 Dec 2026

Two TNG rails were built and then removed. This file records what they were and
why they are gone, so nobody rebuilds them without new information.

**FPX online banking through Chip is now the only payment method.**

## What was removed

| Component | Files |
|---|---|
| DuitNow QR checkout page | `app/(app)/wallet/tng/page.tsx` |
| QR render endpoint | `app/api/payments/qr/route.ts` |
| Phone-notification bridge | `app/api/payments/notify/route.ts` |
| TNGD cashier callbacks | `app/api/payments/tngd/notify`, `.../tngd/return` |
| Mock provider webhook | `app/api/payments/webhook/route.ts` |
| Dev payment simulator | `app/api/payments/simulate/route.ts` |
| DuitNow payload builder | `lib/services/duitnow.ts` |
| Notification matcher | `lib/services/duitnow-match.ts` |
| TNGD client | `lib/services/tngd.ts` |
| Their checks | `scripts/check-tngd*.ts`, `scripts/check-duitnow-*.ts` |

The `CheckoutMethod` union is now `"chip_fpx" | "chip_duitnow_qr" | "payhalal"`.
`payhalal` survives only so historic payments still read back; it is not offered
at checkout.

## Why the DuitNow QR rail could not stay

The merchant's TNG Business QR is **static**. It cannot carry an amount, and it
cannot be converted into a dynamic QR.

Measured against the live account (acquirer `890053`, QR id
`MDN16852238874812286`):

| Payload | Result |
|---|---|
| static `11`, no amount | account resolves |
| static `11` + amount | account resolves, **amount ignored** |
| static `11` + amount + reference | account resolves, **amount ignored** |
| dynamic `12` + amount | **rejected — "unable to verify account number"** |
| dynamic `12` + amount + reference | **rejected — "unable to verify account number"** |

A working dynamic DuitNow QR from a third-party gateway was later decoded for
comparison. It used the **same acquirer** (`890053`) and the same AID, but a
short 12-digit **per-order** id in tag `26/02` where the merchant's static QR
carries a permanent 20-character `MDN…` account id. Re-fetching the same order
returned the same id; a different order number returned no order. **That
per-order id is issued by the acquirer and cannot be synthesised locally** — a
wallet resolves it by asking the acquirer, so an invented id resolves to nothing.

So the amount could never be carried in the QR. The customer had to scan a
static QR and type the figure, which is a worse experience than FPX and needed a
phone-notification bridge to confirm payment.

## Why the TNGD cashier rail was removed too

That rail WOULD have set the amount (TNGD issues a per-order cashier URL with
the amount on the page and a transaction id). It was written, tested and
deployed. It was removed because of an onboarding blocker, not a technical one:

- TNGD web acquiring needs **settlement bank details**. TNGD's partner
  settlement doc: *"The settlement is done on a T+1 basis and the relevant amount
  is credited into the partner's bank account. The bank details are captured
  during the onboarding process."*
- **PERSIS has no bank account.** The business is registered (SSM
  `202603129636` / `IP0625554-D`, sole proprietorship, owner NURUL FADHILAH
  BINTI ABDULLAH @ CHIN PET) but has no bank account in the business name.

There is also a name mismatch to reconcile if this is ever revisited: the TNG
merchant is registered to ROHAIZAT BIN ALWI (business account `9988000573372`),
while the SSM-registered owner is NURUL FADHILAH BINTI ABDULLAH @ CHIN PET.

**If PERSIS ever opens a business bank account**, the cashier rail is worth
rebuilding — it is the only TNG route that sets the amount without the customer
typing it. The code is in git history before commit that removed it (see
`git log --follow lib/services/tngd.ts`).

## What the customer sees now

Only "Pay by FPX". The wallet's `paymentMethods` reports `{ chip_fpx }` and
nothing else.

## Leftover config

These Railway variables are no longer read and can be deleted:

```
DUITNOW_STATIC_QR  DUITNOW_MERCHANT_NAME  DUITNOW_MERCHANT_CITY
DUITNOW_ACQUIRER_ID  DUITNOW_QR_ID  DUITNOW_CHECKOUT_ENABLED
TNG_PROVIDER  TNG_MERCHANT_ID  TNG_WEBHOOK_SECRET  TNG_MOCK_AUTO_VERIFY
TNGD_ENV  TNGD_API_BASE  TNGD_CLIENT_ID  TNGD_CLIENT_SECRET
TNGD_MERCHANT_ID  TNGD_PRODUCT_CODE  TNGD_PRIVATE_KEY  TNGD_PUBLIC_KEY
PAYMENT_NOTIFY_SECRET
```

Leaving them set is harmless — nothing reads them.

Historic payments still display correctly: `payments` rows with `provider:
"duitnow_qr"` or `"tngd"` keep their `discountSen`, `payableSen` and `expiresAt`
fields as read-only history.
