# Pamodzi security hardening runbook

## Architecture assumptions
Pamodzi currently uses a custom HMAC-signed, HTTP-only session cookie. Its server-side database adapter uses the Supabase `service_role` key. It does not map Pamodzi user IDs to Supabase Auth user IDs. Therefore, do not use `auth.uid()` policies as the primary ownership control for this architecture.

The API must authenticate the Pamodzi session and every database operation must constrain records by the authenticated Pamodzi `userId`. Keep the service-role key server-only. Request IDs use Node's `AsyncLocalStorage` so concurrent requests do not share a mutable global request context.

## Required operator actions

1. **Rotate credentials.** Treat every credential previously committed in `.env.local` as exposed. Rotate the Supabase service-role key and any other real secrets in that file. Update Vercel (or the actual deployment host) and local environment variables with the new values. Never paste secret values into issues, chat, or commits.
2. **Remove the tracked environment file.** The repository ignores `.env*`, but ignore rules do not untrack a file already committed. Remove `.env.local` from the repository after confirming production secrets are configured in the deployment environment. Removing the latest copy does not remove old copies from Git history.
3. **Review Git history.** After rotating secrets, coordinate a history rewrite to purge old environment-file blobs. This changes commit IDs and requires a coordinated force-push; do not do it while collaborators are pushing.
4. **Review database hardening before applying it.** The updated SQL scripts revoke direct `anon` and `authenticated` table privileges only for the ten Pamodzi application tables listed in the scripts, and enable RLS on those tables. They do not alter unrelated public-schema tables or sequences. Confirm the live table list and every direct Supabase client/integration before running. Take a backup, apply only after review, and verify grants and RLS state. No SQL has been applied by this repository work.
5. **Configure deployment secrets.** Set a cryptographically random `PAMODZI_SESSION_SECRET` of at least 32 characters in the production environment. Redeploy after changing secrets.
6. **Use a shared rate limiter.** The repository now scopes login and registration limits by the hosting proxy's `x-real-ip` value and periodically removes expired local buckets. This reduces accidental global lockouts and unbounded map growth, but the limiter is still process-local and is not a reliable distributed control on serverless hosting. Use a shared store (for example, a managed Redis-compatible service) before relying on rate limits for production abuse protection.

## Application-level ownership checks

Application logging recursively redacts common personal-data fields in structured context/metadata and records request paths without query strings. Error logs now use a generic message and omit raw stack/details/hints, and direct database console logs no longer print raw provider errors. Review new log fields before adding them.

Database write helpers verify that referenced properties and tenants belong to the authenticated Pamodzi user before creating tenants, units, payments, or maintenance issues. Payment amounts and tenant/unit labels are read from the owned tenant record rather than trusted from the request; issue tenant/unit labels are also derived from the tenant record. These are application checks because the service-role client bypasses Supabase RLS. The API route audit found owner filters on reads, updates, deletes, payment confirmation, and notification changes. Automated cross-account tests are still required before merge. GitHub Actions runs dependency installation, a full npm audit, ESLint, TypeScript checking, validation tests, and a production build on pull requests. The dependency update moves Next.js and its matching ESLint config to 16.5.3; the refreshed lockfile audit reported zero vulnerabilities. The full CI workflow passed on commit 2a3bb6ee3af66f30698db0f02d4080c5963ab975.

Session revocation remains process-local. Logging out deletes the browser cookie, but a copied signed session token is not guaranteed to be revoked across serverless instances before its expiry. A persistent shared session/revocation store is a separate follow-up.

## Important limitation
The repository changes alone cannot rotate Supabase keys, change the live database, update Vercel environment variables, or erase secrets from existing Git history. Those steps must be completed in the relevant service dashboards and coordinated with a maintainer.


## Business logic and data integrity review

The follow-up review identified and addressed several correctness issues:

- Property `total_units` is the configured capacity. Unit creation no longer overwrites it with the current number of unit records; occupied count and expected monthly rent are calculated separately.
- Unit capacity is checked by the API and is also protected by database triggers in `docs/migrations/202612280002_business_integrity_hardening.sql`, including concurrent insert protection.
- Unit names are unique within a property. The migration stops for manual cleanup if existing duplicates would prevent the constraint.
- Tenant email, phone, and NRC uniqueness ignores blank optional email/phone values; phone numbers are normalized before storage. The migration checks existing duplicates before replacing indexes.
- Tenant rent is treated as the contracted rent for property expected monthly revenue; property summaries are recalculated after tenant rent changes and tenant deletion.
- Payment confirmation preserves the originally entered transaction date. New payment records are forced to pending; only the confirmation endpoint can mark them paid.
- Unit deletion is rejected while a tenant is still linked.
- Unit PATCH input is validated and cannot directly change the tenant relationship. Tenant unit/property reassignment is also rejected until a dedicated relationship-safe workflow exists.
- App-data loading now fails rather than silently returning partial empty arrays when a required database query fails.
- Activity feed content is rendered as text rather than raw HTML.
- UI actions that previously claimed to send reminders, reset passwords, or save profile/notification settings without a backend implementation are now clearly marked unavailable or disabled.

### Business rules that still need an explicit decision

The current tenant schema stores one `tenant_id` on each unit and one unit/property label on each tenant. However, the UI and old database helper comments suggest that multiple tenants may share a unit and that one tenant may rent multiple units. Those are many-to-many relationships and cannot be represented reliably by the current columns. Do not enable those workflows until the tenancy model is agreed and migrated.

Revenue charts are now calculated from confirmed payments and their tenants' property IDs; they no longer depend on a manually populated `revenue_data` table. Payment and issue creation derive tenant labels from the owned tenant record. Automatic overdue detection is still not implemented because the payment model has no due-date/grace-period rule. In-app notification and activity tables still have no writers. Reminder delivery, password reset, profile editing, and notification preferences remain unimplemented; the UI no longer claims these actions succeeded.

Do not run `docs/migrations/202612280002_business_integrity_hardening.sql` until the tenancy rule below is confirmed: its tenant identity indexes assume one tenant record per person per landlord account. If the intended product rule is multiple tenants sharing one unit or one tenant renting multiple units, the schema needs a tenant-unit junction table and the migration must be adjusted first. The migration files have not been executed against the live Supabase project. Review and back up first.


## Data retention warning

Deleting a tenant currently cascades to that tenant's payments and maintenance issues. Deleting a property cascades to its units, tenants, payments, and issues. This is destructive and may remove financial history needed for audit/accounting. Before production use, decide whether tenant/property deletion should be replaced by archival/soft deletion so historical payment and maintenance records remain available.
