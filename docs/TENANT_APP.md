# Pamodzi Tenant App integration

The Flutter tenant app at https://github.com/Haka-MGB/Pamodzi-Tenant uses this
repository as its only backend. Tenant requests use signed `tn.` bearer tokens;
landlord requests continue to use the existing landlord session cookie. The
Supabase service-role key remains server-side.

## Tenant feature migration

1. Back up the Supabase database.
2. Apply `scripts/tenant-app-tables.sql` if the original tenant integration
   tables have not yet been installed.
3. Apply `scripts/tenant-features-2026-12.sql` once the original tables exist.
   This migration adds email tokens, tenant notifications, private storage
   buckets, document metadata, payment/repair attachment columns, and
   configurable rent terms. It is additive and idempotent, but still requires
   review and a backup before execution.
4. Configure `PAMODZI_APP_URL` with the canonical HTTPS deployment URL,
   `RESEND_API_KEY`, and `PAMODZI_EMAIL_FROM` using a verified sender domain.
   Do not derive email links from the incoming request host or commit real secrets.
5. Deploy the landlord API branch, then build the Flutter app with
   `--dart-define=API_URL=https://your-deployed-host`.

## Implemented tenant workflows

- Account registration now requires email verification; sign-in re-sends a
  verification link when the account is not verified. Pending email changes
  can be resent from tenant account settings.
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
- apply both SQL files to a disposable Supabase database and test idempotency;
- test email delivery with a verified sender;
- test upload size/type restrictions and signed-URL expiry;
- test multi-landlord isolation, rejected payment, late-fee boundaries,
  ended-tenancy read-only access, and poor-network recovery.

Never apply these SQL files to production as part of a code deployment.