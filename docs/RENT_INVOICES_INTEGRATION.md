# Rent invoices and tenant payment integration

This branch merges the invoice-first payment path with the full tenant feature
set (accounts, verification, notifications, proof uploads, lease documents and
rent terms) onto a single backend for both the landlord portal and the tenant
Flutter app.

## Tenant API contract

`GET /api/tenant/links/{linkId}` returns, for an approved or ended link:

- `summary` with `total`, `confirmed`, `pending`, `remaining` and
  `availableToSubmit` (kwacha). When the current period has an issued invoice
  these come from the invoice (`total − confirmed − pending` capped at zero);
  otherwise the ledger fallback keeps pre-invoice tenants working. Ended links
  return `summary: null`.
- `invoices`: array of `{ id, period, status, issueDate, dueDate, currency,
  totalAmount, confirmedAmount, pendingAmount, remainingAmount,
  availableToSubmit, lateFeeAmount, notes, cancellationReason, items:
  [{ description, amount }], payments: [...] }`. `status` is exactly one of
  `paid | partial | pending | overdue | cancelled` — the database stores the
  same vocabulary, so nothing is translated on the wire.
- `paymentDestinations`: array of `{ type: 'manual'|'automated', provider,
  accountNumber, accountName, instructions }`. `paymentDestination` (singular)
  is kept as the first entry for older app builds.
- `payments`, `issues`, `documents` keep flowing from the historic ledger,
  issues and private lease-document tables, including signed proof/photo URLs
  and rejection reasons. Ended links only expose records created before the
  connection ended.

`POST /api/tenant/links/{linkId}/payments` accepts
`{ amount | amountMinor, method, period?, transactionId, invoiceId? }` and
returns `{ paymentId }`. When `invoiceId` is present the database function
`pamodzi_submit_invoice_payment` locks the invoice row, caps the amount at
`total − confirmed − pending`, rejects a repeated transaction reference, and
inserts the ledger row linked to the invoice in the same transaction. The same
behaviour is available at `POST
/api/tenant/links/{linkId}/invoices/{invoiceId}/payments`.

Tenant invoice reads are also available standalone:
`GET /api/tenant/links/{id}/invoices` and
`GET /api/tenant/links/{id}/invoices/{invoiceId}`.

## Landlord surface

- `GET/POST /api/invoices` — filtered invoice list and server-validated
  creation. Totals are recomputed from the parsed items; a rent line
  (description matching `rent`, optionally `Monthly rent` or
  `Rent for <period>`) must equal the tenant's configured rent, otherwise the
  request fails with 422.
- `GET/PATCH /api/invoices/{id}` — detail view; PATCH edits items (only while
  no payment submissions exist) or cancels with a mandatory reason. Invoices
  with confirmed payments cannot be cancelled; the API directs the landlord to a
  credit-adjustment invoice instead. Cancelling auto-rejects pending
  submissions and notifies the tenant with the reason.
- `GET/POST /api/payment-destinations`, `PATCH/DELETE
  /api/payment-destinations/{id}` — destination CRUD with Zambian validation:
  MTN 096/076/075, Airtel 097/077, Zamtel 095/075 prefixes must match the
  chosen provider (stored canonically as `+260…`), bank accounts must be 4–34
  characters with at least four digits, and `automated` is only allowed for
  gateway-connected mobile-money providers.
- `GET/PUT /api/payment-settings` — collection mode only (`direct` |
  `pamodzi`).
- `PATCH /api/payments/{id}/confirm` — optional `confirmedAmount` records a
  partial confirmation. A confirmed K 200 against a K 2,200 invoice leaves the
  invoice `partial`, not `paid`. The tenant receives an in-app notification
  that names the invoice and its new state.
- `PATCH /api/payments/{id}/reject` — mandatory reason, tenant notification
  includes the reason, and the reserved invoice balance is released
  automatically because reservations only count pending and paid rows.
- Payment proof remains visible through `GET /api/payments/{id}/proof` and
  tenant uploads stay on `/api/tenant/links/{id}/payments/{paymentId}/proof`.

## Recurring generation and arrears

`GET /api/cron/invoices` (Vercel cron daily, guarded by `CRON_SECRET`):

1. issues the current period's invoice for every lease whose rent terms define
   a due day — the unique `(owner_id, tenant_id, period)` constraint keeps this
   idempotent, including races with manual creation;
2. flips `pending`/`partial` invoices to `overdue` once `due_date + grace_days`
   has passed;
3. records `late_fee_minor` using the tenant's terms (fixed amount or a
   percentage of the invoice's remaining balance), the same formula the tenant
   arrears card applies;
4. notifies tenants on issue and on overdue, deduplicated per invoice.

## Migration

Apply `docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql`
after review and a backup. It is additive and idempotent, and consolidates the
tenant-account tables, invoices, destinations and both database functions in
one place. The earlier draft scripts (`scripts/tenant-app-tables.sql`,
`scripts/tenant-features-2026-12.sql`) were removed to keep a single source of
truth; the migration also normalises draft status values and drops the draft
`invoice_payment_submissions` table if it was ever created. Apply it from
`docs/migrations/` together with `setup-supabase.sql` on fresh installs, and
confirm the result with `docs/migrations/verify-migration.sql`.

Access control posture: RLS is enabled on every new table with no policies for
`anon`/`authenticated` and no grants to those roles — both apps reach the
database only through server routes holding the service-role key, where
landlord sessions and signed tenant tokens are scoped by `owner_id`/`tenant_id`
and re-checked inside the SQL functions.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`, then
the end-to-end flow against a disposable database with
`PAMODZI_AUTO_VERIFY_ACCOUNTS=true`:

`BASE_URL=http://localhost:3000 node tests/integration/tenant-flow.mjs`

The script covers landlord registration, tenant accounts and connections,
rent-terms configuration, invoice creation (including a rent-line mismatch
rejection), tenant invoice/destination visibility, partial submission and
balance capping, duplicate transaction rejection, partial confirmation leaving
the invoice `partial`, the rejection path and notification delivery.

Automated collection ("pamodzi" mode) is still not activated by configuration
alone; a licensed payment partner must confirm merchant setup first.
