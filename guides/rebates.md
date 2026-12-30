# Rebates

A Rebate is money that a customer gets back after a period, such as 3% of a year's turnover. It is never part of a looked-up price, so price lookups don't change. A discount on the price itself is a Price Adjustment.

Grula works Rebates out from the invoice lines that it receives for sales checks. An integration doesn't send anything else. The feature has to be switched on for the Organization, together with sales checks. Until then, the API answers 404, and `GET /api/v1/rebates/availability` says `enabled: false`.

## What has to be in the invoice lines

Read the guide `sales-checks` for how to send lines. For Rebates, these matter:

- Only the step `Invoice` counts. Orders don't.
- `customer` must be the number that the Rebate Agreement names. An agreement can name several, and their purchases are added up.
- `documentDate` decides in which Rebate Period a line counts. An invoice and its credit note each count on their own date.
- `drivers` are needed for agreements that cover only some products. A line without a value for such a driver doesn't count, and Grula shows how much was left out. An invoice line that names its order in `origin` gets missing values from there.
- `isProduct: false` keeps freight and services out of the turnover.
- `creditedInvoice` tells a returned product from a lowered price. That matters for agreements that pay per unit.
- Lines in another currency than the agreement's don't count.

Invoices are kept for 13 months, and for 25 months in an Environment that has a Rebate Agreement.

## Read the result

- `GetRebateOverview` adds up, per currency, what running periods have earned so far, what waits for approval, and what is approved but not credited yet.
- `GetRebateAgreements` lists the agreements, each with one period. `readyToSettle=true` leaves only those with a period to approve.
- `GetRebateAgreement` returns the terms and every period. `result` holds the Counted Turnover, the amount, the tier reached and what is missing to the next one. `settlement` holds what was approved. If invoices changed since then, `resultNow` says what the period would earn today.
- `ExportRebatePurchases` returns the lines that count in one period as a CSV file.

The amount of a running period is what was earned so far, not a forecast.

## After the approval

A person approves each period in Grula. From then on, its amount no longer changes. Grula pays nothing out and creates no credit note: accounting issues it in the ERP.

An integration can then record the number with `RecordRebateCreditNote`, using the token of an Editor, Manager or Administrator. Grula then leaves that credit note out of the turnover of the next period. It needs the `version` from `GetRebateAgreement`. If the answer is 409, read the agreement again first.

An integration shouldn't approve or withdraw settlements, or change agreements. That is about money owed to a customer, and a person has to answer for it.
