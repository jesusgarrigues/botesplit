# Payment methods for settlements

When people settle up, they record the **date** and **how it was paid**. Every installation has:

- **Always available:** cash, bank transfer (and "Other" for the administrator's custom methods).
- **By country:** the payment apps used where the server is installed. The administrator chooses the *installation country* (it is guessed from the first administrator's browser region) in **Administration → Payment methods**, and the matching apps are enabled by default.
- **Administrator control:** switch the defaults off and enable any other method from the catalogue, or add **custom** methods (e.g. a local app or a company payment portal).

The catalogue lives in [`shared/payment-methods.js`](../shared/payment-methods.js): `{ id, name, countries[] }` where `countries` are the ISO 3166-1 codes in which the method is **on by default**. Brand names are not translated.

## Built-in methods by region

**Europe** — Bizum (ES) · MB WAY (PT) · Wero (DE, FR, BE, LU, NL) · iDEAL (NL) · Tikkie (NL) · Payconiq (BE, LU) · Lydia/Sumeria and Paylib (FR) · Satispay (IT, LU) · Bancomat Pay (IT) · BLIK (PL) · TWINT (CH) · Swish (SE) · Vipps (NO, SE) · MobilePay (DK, FI) · IRIS (GR, CY) · Monzo (GB) · Revolut (36 countries) · SBP (RU) · Kaspi (KZ)

**Americas** — Venmo, Zelle, Cash App, Apple Cash (US) · Cash App (GB) · Interac e-Transfer (CA) · SPEI (MX) · Mercado Pago (AR, BR, MX, CL, CO, PE, UY) · Pix and PicPay (BR) · Nequi, Daviplata, Bre-B (CO) · Yape and Plin (PE)

**Asia-Pacific** — UPI (IN) · GCash and Maya (PH) · PromptPay (TH) · PayNow (SG) · DuitNow and Touch 'n Go (MY) · QRIS, GoPay, OVO and DANA (ID) · MoMo and ZaloPay (VN) · Alipay and WeChat Pay (CN) · FPS and PayMe (HK) · PayPay (JP) · KakaoPay and Toss (KR) · PayID (AU) · bKash and Nagad (BD) · Easypaisa and JazzCash (PK)

**Middle East & Africa** — Bit and PayBox (IL) · STC Pay (SA) · InstaPay and Vodafone Cash (EG) · M-Pesa (KE, TZ, MZ, LS, GH, EG, ET, CD) · MTN MoMo (GH, UG, RW, CM, CI, ZM) · Airtel Money (UG, TZ, ZM, KE, MW) · Orange Money (SN, CI, ML, CM, BF, MG) · Wave (SN, CI, ML, BF, UG) · OPay and PalmPay (NG) · SnapScan and Zapper (ZA)

**Global** — PayPal (25 countries by default; available everywhere) · Wise (available everywhere, off by default)

## Research and confidence

Compiled on **2026-12-20** from the operators' own pages and payment-industry reports (EPI/Wero, iDEAL, EMPSA/EuroPA, Vipps MobilePay, EBANX, Stripe and central-bank publications). Notes:

- **Wero** is live for person-to-person payments in Germany, France and Belgium and is replacing **iDEAL** in the Netherlands in stages from 2026 (the final switch-off date is provisional). Luxembourg is migrating from Payconiq.
- **Vipps MobilePay** merged the Nordic apps: the Vipps brand is used in Norway and Sweden, MobilePay in Denmark and Finland.
- **Bizum, Bancomat Pay and MB WAY** are interoperable (EuroPA); BLIK and Vipps MobilePay have joined the alliance.
- **Medium confidence:** Lydia/Sumeria branding (France), Bre-B (Colombia, recently launched), the exact country lists for mobile-money operators in Africa and Revolut's country list. These only decide what is **on by default**; the administrator can change them.

This is a living list: apps launch, merge and disappear. Please send corrections or additions as a pull request or an issue.

## Combining methods

A payment can use several methods at once (e.g. 3 € cash + 10 € Bizum + 3 € transfer); the parts must add up to the amount. See [COMMUNITIES](COMMUNITIES.md).

## Individual group balances

A suggested transfer can be recorded in full or in part. The app records money already transferred outside BoteSplit.

- **Advance** credits the actual payer and reduces the recipient's credit. The original debtor still owes the group. The transfer plan can redistribute who repays whom after netting.
- **Gift** credits the original debtor, records who actually paid, and leaves the donor's net balance unchanged.
- **Forgiveness** reduces the creditor's claim and the debtor's debt equally. It creates no cash movement and contributes nothing to spending.

Only the actual payer can record a gift or advance. Only the creditor can waive a debt. The server validates the current individual transfer amount on each new operation, including offline sync. Only the author can reverse these special entries. Household and community totals continue to use individual group balances. Fund deposits and withdrawals remain separate.

## Group payments

In Balances, select a suggested payment and enter the amount actually paid. The preview shows what remains on that transfer. Recording it immediately adjusts group balances. Suggestions can change after any payment. For up to 15 nonzero balances (including the fund or grouped households), the planner minimizes transfer count exactly. Larger groups use a largest-first approximation to bound work on phones.

A creditor can share a link or locally generated QR. This is a link to the current plan, never an invitation or a payment authorization. Only existing members can open the group. Participants see the current matching transfer highlighted. Check the latest amount before paying. No money moves in BoteSplit.

Only the recipient can acknowledge a synced payment online. This timestamps the record without changing balances again. The downloadable text acknowledgment is a group record, not a bank statement. Forgiveness has no receipt. Deleting a payment also removes its acknowledgment from the app.

Admins can enable weekly collection reminders separately from debt reminders. Members can then manage these alerts in their notification preferences. On Mondays after 08:00 UTC, the server checks positive net balances in active groups. No reminders are sent to people without accounts.
