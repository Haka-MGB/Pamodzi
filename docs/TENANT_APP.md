# Pamodzi Tenant App integration

The Flutter tenant app at https://github.com/Haka-MGB/Pamodzi-Tenant uses this
repository as its only backend. The deployed API host is
`https://pamodzi-pms.vercel.app` (the earlier `pamodzi-phi.vercel.app` host is
retired). Tenant requests use signed `tn.` bearer tokens;
landlord requests continue to use the existing landlord session cookie. The
Supabase service-role key remains server-side.

## Tenant feature migration

1. Back up the Supabase database.
2. Apply `docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql`.
   This single consolidated migration installs the tenant account, connection,
   notification, document, rent-terms, invoice and payment-destination tables,
   the two invoice payment functions, the private storage buckets and the
   deny-by-default RLS posture. It is additive and idempotent, but still needs
   review, a backup, and a rehearsal against a copy of the database first.
   After applying it, run `docs/migrations/verify-migration.sql` on the same copy: it
   asserts table presence, the unique invoice-period constraint, the payments
   to invoices foreign key, enabled RLS, function signatures and status
   normalisation, and fails loudly if anything is missing.
3. Configure `PAMODZI_APP_URL` with the canonical HTTPS deployment URL,
   `RESEND_API_KEY`, and `PAMODZI_EMAIL_FROM` using a verified sender domain.
   Do not derive email links from the incoming request host or commit real secrets.
   Set `CRON_SECRET` for the daily recurring invoice job; on disposable test
   deployments only, `PAMODZI_AUTO_VERIFY_ACCOUNTS=true` skips tenant email
   verification so integration flows can sign in.
4. Deploy the landlord API branch, then build the Flutter app with
   `--dart-define=API_URL=https://your-deployed-host`.

## Implemented tenant workflows

- Account registration now requires email verification; sign-in re-sends a
  verification link when the account is not verified. The sign-in screen can
  also request another verification email without an active session. Pending
  email changes can be resent from tenant account settings.
- Password reset by email, signed-in password changes, and profile updates.
- Landlord connection approval/rejection/end events appear in the tenant inbox.
- Tenant payment proof and repair photo uploads use private Supabase Storage.
- Landlords can view private payment proof and repair photos through short-lived
  signed URLs, reject pending payments with a reason, and notify tenants.
- Confirmed payments produce tenant in-app notifications.
- Landlords can upload private PDF lease documents for a tenant.
- Rent due day, grace period and late-fee terms are configurable per tenant.
  The tenant app displays estimated arrears and late fees; it does not
  automatically charge them.
- Tenants can view tenancy documents, upload evidence, see rejection reasons,
  receive notifications, and create PDF receipts for confirmed payments.
- Itemised rent invoices are visible in the tenant app with per-item charges,
  confirmed/pending/remaining amounts and `summary.availableToSubmit`; tenants
  submit payments against an invoice, and partial confirmations leave the
  invoice partially paid until its total is covered.
- Payment destinations configured by the landlord (mobile money or bank) are
  shown beside invoices with manual or automated instructions.
- Tenant notifications are emitted for invoice issued, invoice overdue,
  payment confirmed, and payment rejected (with the landlord's reason);
  landlords are notified when a tenant submits a payment or attaches proof.

## Security and data rules

- The tenant app must never connect directly to Supabase.
- Tenant records are always scoped by account, landlord, and linked tenant.
- Uploads are private; the API returns short-lived signed URLs only after
  checking the tenant-link or landlord ownership.
- A tenant can upload payment proof only to a pending payment belonging to
  that tenancy. Repair photos are similarly scoped.
- Ended tenancies remain read-only and only expose records created before the
  connection ended.
- A late fee is only calculated when the landlord has explicitly configured
  due-day and fee terms. No fee is invented by the app.
- Rent reminders are in-app notifications generated when the tenant loads the
  tenancy and a configured due date is within three days or has passed. They
  are not push notifications or scheduled emails; they do not run while the
  tenant never opens the app.

## Verification still required

The code changes have not yet been validated by a successful full CI run or
end-to-end test against a disposable Supabase project. Before production:
- run landlord lint, typecheck, unit/integration tests and build;
- run Flutter format, analyze, tests and Android build;
- apply the consolidated migration to a disposable copy of the Supabase
  database, then run it a second time to prove idempotency, and exercise the
  invoice, partial-confirmation, duplicate-transaction and rejection paths;
- test email delivery with a verified sender;
- test upload size/type restrictions and signed-URL expiry;
- test multi-landlord isolation, rejected payment, late-fee boundaries,
  ended-tenancy read-only access, and poor-network recovery.

Never apply these SQL files to production as part of a code deployment.