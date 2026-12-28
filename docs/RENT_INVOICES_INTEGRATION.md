# Rent invoices and tenant payment integration

This change introduces an invoice-first payment path while preserving the existing landlord payments ledger.

## What is included

- Landlord-controlled payment destination settings in the existing Settings screen.
- Landlord invoice creation screen at **Finance → Invoices**.
- Invoice items and totals stored in integer ngwee.
- Tenant account registration, login, landlord connection requests and landlord-side approval endpoints.
- Tenant tenancy response now includes issued invoices, itemised charges and payment destination instructions.
- Tenant Flutter payment screen displays the invoice amount as read-only and submits against an invoice ID.
- Payment reservations and landlord confirmations use database functions that lock the invoice row to prevent concurrent submissions from exceeding its total.
- Existing historic records in `payments` remain in place.

## Required deployment steps

1. Review and apply `supabase/migrations/202612280001_rent_invoices_and_payment_destinations.sql` to the intended Supabase environment.
2. Deploy the landlord Next.js application from this branch after review.
3. Build the Flutter tenant app with its existing `API_URL` pointing at the deployed landlord API.
4. Create/update landlord tenant records with the same email or phone used by tenant accounts before approving a tenant connection.
5. Configure a landlord's direct bank/mobile-money destination in Settings before asking tenants to pay.

## Payment behaviour

- Direct payment is the supported initial mode: the tenant sends money to the landlord's displayed destination, then submits the transaction reference in Pamodzi.
- The landlord confirms the submission. A confirmed receipt should only be issued after this confirmation.
- Tenant-submitted amounts cannot exceed the remaining invoice balance; amounts are supplied in integer ngwee.
- Pending submissions reserve part of the invoice balance so multiple pending submissions cannot overbook it.
- Gateway collection is **not activated** by selecting the Pamodzi collection mode. A licensed payment partner must first confirm merchant-specific collection, settlement, reconciliation, webhook signing and landlord-borne fees. Do not route or pool third-party funds through Pamodzi until the legal and provider model is confirmed.
- Transaction charges are not added to the tenant invoice.

## Important review items

- This is a draft integration branch. Run the repository's lint, typecheck, tests and production build before merging.
- The new migration has not been run against any live database.
- Existing historic payments are not automatically converted into invoices. Issue new invoices for new billing periods; reconcile historic balances separately.
- Existing tenant issue and payment-history responses are preserved. Documents and other future tenant features should be checked against their current endpoints before release.
- Review tenant connection approval UX and ensure invite codes are shared securely.
- Review invoice creation rules, due-date policy, late charges and whether partial payments should be allowed before production.
