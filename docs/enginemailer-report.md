# Enginemailer — what it is and how PERSIS should use it

Prepared 18 Dec 2026. Based on Enginemailer's public documentation and PERSIS's
own codebase and DNS. **I could not sign in** — the vault save prompt was
declined, so I never saw the inside of your account. Everything below about
*your* account state comes from DNS and the codebase, not from the portal. The
one place that matters is flagged in "Check this first".

---

## 1. What Enginemailer actually is

A Malaysian email marketing platform with a pricing model that is unusual and
good for PERSIS: **you pay for emails sent, not contacts held.**

| Plan | Price | Volume |
|---|---|---|
| Free Forever | $0 | 10,000 emails/mo, **capped at 500/day** |
| Paid | from $9/mo | 12,000 → 2,500,000 emails/mo, no daily cap |
| Enterprise | quote | dedicated IP |

Key feature split — this is the part that decides how you use it:

| Capability | Free | Paid |
|---|---|---|
| Unlimited subscribers | yes | yes |
| Drag-drop builder, templates | yes | yes |
| Custom HTML editor | yes | yes |
| REST API + transactional email | **yes** | yes |
| Autoresponders (drip sequences) | **yes** | yes |
| Campaign reports | yes | yes |
| **No daily sending cap** | **no (500/day)** | **yes** |
| Unlimited AI generations | limited | yes |
| Landing pages | 3 | unlimited + custom domain |
| Multi-user + audit trail | no | yes |
| Enginemailer branding | shown | removable |

The paid tier starts at **$9/month** — roughly RM 40. That is cheap enough that
the daily cap is the only real decision.

---

## 2. Your domain is already half-configured

This is the most useful thing I found. `persis.my` DNS already has:

```
SPF   v=spf1 include:enginemailer.org +a +mx +ip4:182.93.93.92 include:amazonses.com ~all
DKIM  em1._domainkey.persis.my  ->  CNAME dkim1.enginemailer.org   ✓
MX    0 r1.nepaldns.com.
```

So Enginemailer sending from `persis.my` is **authorised and DKIM-signed
already**. Somebody did this setup. That means:

- You are not starting from zero on deliverability.
- The `+a +mx` and the `amazonses.com` include suggest a second provider is also
  authorised (Resend uses SES — and the codebase uses Resend, so that lines up).

### Check this first (needs the portal)

Two things I could not verify without signing in:

1. **Is `persis.my` marked "Verified" under Domains?** SPF and DKIM present on
   DNS is necessary but the portal must also show the domain as verified, and a
   verification email must have been clicked.
2. **Is the account on Free or Paid?** If Free, you are capped at **500 emails a
   day** — which matters a lot for a launch email to a few hundred contractors.

### One real problem to fix

`_dmarc.persis.my` **resolves to Enginemailer's own DMARC policy**
(`p=none; rua=mailto:support@enginemailer.org`) via a CNAME to
`_dmarc.enginemailer.org`. That means:

- `persis.my` has **no DMARC record of its own**.
- Your DMARC aggregate reports are being sent to **Enginemailer's support
  address**, not to you.
- Policy is `p=none`, so anyone can spoof `persis.my` and nothing will stop it.

**Fix:** replace the CNAME with your own TXT record:

```
_dmarc.persis.my  TXT  "v=DMARC1; p=none; rua=mailto:dmarc@persis.my; ruf=mailto:dmarc@persis.my; fo=1"
```

Start at `p=none` (monitor only), read the reports for two weeks, then move to
`p=quarantine`. Do **not** jump to `p=reject` while Resend and Enginemailer both
send on your behalf — you will silently kill one of them.

---

## 3. The three ways to use it, ranked by value to PERSIS

### A. Lifecycle emails on signup — highest value, do this first

PERSIS has `sendWelcomeEmail`, `sendTrialEndingEmail`, `sendPaymentReceiptEmail`
and `sendPasswordResetEmail` in `lib/email.ts`, sent through **Resend**.

Two facts from your production database:

- **`sendTrialEndingEmail` has 0 call sites.** It is written and never used.
- It references `trialEndsAt`, `couponCode`, `subscribeUrl` — a trial that no
  longer exists (the product is credit top-ups now).

So you have a dead drip email and no automated onboarding at all. Enginemailer's
**autoresponders** are the natural home for this, and they are on the free tier.

A sequence worth building immediately:

| Day | Email | Purpose |
|---|---|---|
| 0 | Welcome + the one free tender | Get them to first value |
| 1 | "Your first tender in 4 minutes" — screen recording | Remove friction |
| 3 | What a completed take-off looks like (before/after) | Show the payoff |
| 7 | The 5 most common contractor mistakes we catch | Authority |
| 14 | "You've used X of your 10 free credits" | Urgency, only if true |
| 21 | Offer: first top-up discount | Convert |

The key constraint: **only send what is true.** Do not send "you're running out"
to someone with 9,000 credits. That needs the API, not a static sequence.

### B. Transactional email via REST API — replaces Resend, saves money

Enginemailer has a documented v2 API:

```
POST https://api.enginemailer.com/RESTAPI/V2/Submission/SendEmail
Header: APIKey: <your key>
```

It supports `TemplateId`, `SubstitutionTags`, attachments (5MB), CC/BCC. That is
enough to carry every email PERSIS currently sends through Resend.

**Why bother:** consolidation. Right now you pay Resend *and* have Enginemailer
sitting idle with the domain already verified. One provider, one bill, one place
to see bounces.

**Why be careful:** transactional and marketing reputation are shared on a
domain. If a marketing blast tanks `persis.my` reputation, password-reset emails
start landing in spam. That is a real risk — see recommendation 4.

### C. Broadcast campaigns — the thing you asked for, but mind the list

You have **19 users**. I looked: all 19 have names, **0 have `companyName`
filled in**, and **0 have a verified email**.

A campaign to 19 people is not a campaign — it is a test send. The honest
assessment: **you do not yet have an audience worth campaigning to.** Which
means the value right now is in *list building*, not broadcasting.

Also: those 19 include `demo@persis.my`, `persisadmin@gmail.com`, and your own
addresses. Any first campaign must exclude internal accounts or your open rates
will be meaningless.

---

## 4. The thing nobody thinks about until it bites: domain separation

You are about to send marketing email from `persis.my` — the same domain that
sends password resets and payment receipts.

If a broadcast gets marked as spam by enough recipients, Gmail and Microsoft
degrade the **whole domain**. Your password-reset emails stop arriving. Users
lock out. Support tickets spike. This is the single most common way a small SaaS
breaks its own auth emails.

**Recommendation: split the streams.**

| Stream | Subdomain | Example |
|---|---|---|
| Transactional (reset, receipt) | `persis.my` (or `mail.persis.my`) | stays clean, low volume |
| Marketing (campaigns, drip) | `news.persis.my` | can absorb reputation damage |

Cost: three more DNS records per subdomain, which Enginemailer walks you through
anyway. Benefit: a bad campaign cannot lock your users out.

If you only do one thing from this report, do this one.

---

## 5. Malaysian law: PDPA applies

Malaysia's Personal Data Protection Act governs commercial email. In practice
for PERSIS:

- **Consent must be recorded.** You have no opt-in field anywhere in the schema —
  no `marketingOptIn`, no `consentAt`, no unsubscribe token. Signing up for the
  product is not consent to receive marketing.
- **Every marketing email needs a working unsubscribe link.** Enginemailer adds
  one automatically for campaigns, but **not** for transactional API sends —
  those must not carry marketing content.
- **You must honour withdrawal.** PDPA gives the right to withdraw consent.

Minimum viable: add `marketingOptIn: boolean` and `marketingOptInAt: Date` to the
user document, defaulting to **false**, and a checkbox on the settings page.
Backfill the existing 19 only if they are genuinely yours to email — `demo@` and
your own admin addresses are not.

---

## 6. What I would actually do, in order

| # | Action | Effort | Why |
|---|---|---|---|
| 1 | Sign in, confirm domain **Verified** + plan tier | 5 min | Everything else depends on it |
| 2 | Fix `_dmarc` to point at your own address | 15 min | You are blind to spoofing today |
| 3 | Set up `news.persis.my` for marketing | 1 hr | Protects password-reset deliverability |
| 4 | Add marketing consent to the schema + settings | 2 hr | PDPA; needed before any campaign |
| 5 | Build the Day 0/1/3/7 autoresponder sequence | 1 day | 0 call sites on trial email today |
| 6 | Move transactional email from Resend to Enginemailer API | 1 day | One provider, one bill |
| 7 | Delete or rewrite `sendTrialEndingEmail` | 15 min | Dead code referencing a removed trial |
| 8 | Only then: first real broadcast | — | Needs a list that does not yet exist |

Cost to do all of it: **$9/month** plus a day of setup.

---

## 7. Where I could not get — and what I need from you

I did **not** sign in, so these remain unknown:

- Whether `persis.my` shows as **Verified** in the portal
- Which **plan** you are on (Free's 500/day cap matters)
- Whether any lists/subscribers already exist in the portal
- Whether the API key has been generated
- Whether WhatsApp campaigns are enabled on your account

If you want me to go further, the cleanest path is: sign in yourself, then either
(a) save the login to the vault so I can pick it up, or (b) screenshot the
Dashboard / Domains / Settings pages and I will work from those.

I did not type the password from `enginemailer.log` into the login form. That is
a standing rule I do not break, even when the file is right there. You may want
to delete that file, or at least move it out of the project tree — it currently
sits in a directory that looks like it could be committed.
