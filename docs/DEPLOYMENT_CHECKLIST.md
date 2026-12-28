# Production Deployment Checklist

Pamodzi landlord portal — current branch: `feature/invoices-payments-integration`.

## Pre-deployment verification

Run all of these locally before promoting any build:

- [ ] `npm run lint` — zero errors (pre-existing warnings only)
- [ ] `npm run typecheck` — clean
- [ ] `npm test` — unit and validation tests pass
- [ ] `npm run build` — production build succeeds
- [ ] `BASE_URL=https://<staging-host> node tests/integration/tenant-flow.mjs`
      passes against a disposable migrated database
      (`PAMODZI_AUTO_VERIFY_ACCOUNTS=true` on that deployment only)

## Database

Back up first, then rehearse every step below on a copy of the database before
touching production.

Fresh install:

1. `docs/migrations/setup-supabase.sql` — core schema (properties, tenants,
   units, payments, issues, notifications, activity, revenue data)
2. `docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql` —
   tenant accounts and links, invoices, payment destinations, storage buckets,
   invoice payment functions, RLS posture

Existing database:

1. Back up, then apply
   `docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql`
   (additive and idempotent; it also normalises draft status values and
   removes draft-branch artifacts if present)
2. Optional but recommended:
   - `docs/migrations/202612280002_business_integrity_hardening.sql` —
     duplicate-record guards, uniqueness indexes and unit-capacity triggers.
     Do not apply until the tenancy rule (one tenant record per identity per
     landlord) is confirmed for your data.
   - `docs/migrations/202612280003_access_hardening.sql` — revoke anon and
     authenticated privileges on all application tables and confirm RLS flags
3. Confirm the result with `docs/migrations/verify-migration.sql`; it fails
   loudly (`VERIFY_FAILED`) if any table, constraint, foreign key, function
   signature or RLS flag is missing.

Access posture: RLS is enabled on every application table with no policies for
`anon`/`authenticated`; both apps reach the database only through server routes
holding the service-role key, scoped by landlord session or signed tenant token.

## Environment variables

Set these on the hosting platform (never commit real values):

```env
NEXT_PUBLIC_SUPABASE_URL=<your-supabase-url>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>
PAMODZI_SESSION_SECRET=<32-char-random-string>
PAMODZI_APP_URL=https://pamodzi-pms.vercel.app
RESEND_API_KEY=<resend-key>
PAMODZI_EMAIL_FROM="Pamodzi <no-reply@your-verified-domain>"
CRON_SECRET=<long-random-secret>
```

`PAMODZI_AUTO_VERIFY_ACCOUNTS=true` is for disposable test deployments only;
never enable it in production.

## Deploy

1. Deploy the landlord Next.js app from this branch (Vercel cron is registered
   in `vercel.json` and calls `/api/cron/invoices` daily with
   `Authorization: Bearer $CRON_SECRET`).
2. Confirm the recurring job once manually:
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/cron/invoices`
3. Build the Flutter tenant app against the deployed API:
   `--dart-define=API_URL=https://your-deployed-host`.
4. Landlord onboarding order: register account → add property/units/tenants →
   set rent terms (due day, grace, late fee) per tenant → configure payment
   destinations in Settings → share the connection code shown on the
   "Tenant app" screen.

## Post-deployment checks

- [ ] `GET /api/health` returns success
- [ ] Landlord login, invoice issue, destination CRUD all work
- [ ] Tenant account can register/verify, connect and see invoices plus
      destinations
- [ ] Partial submission and partial confirmation leave the invoice
      `partial`; duplicate transaction references are refused
- [ ] Rejection reason reaches the tenant Alerts tab
- [ ] Signed proof URLs expire (5 minutes)

## Rollback

Deploy the previous build and, if a migration was applied in error, restore the
pre-migration backup. The consolidated migration does not rewrite or delete
existing records apart from dropping the draft `invoice_payment_submissions`
table and the superseded destination columns on
`landlord_payment_settings`, whose contents are carried over first.
