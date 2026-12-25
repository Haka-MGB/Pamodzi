# Pamodzi security hardening runbook

## Architecture assumptions
Pamodzi currently uses a custom HMAC-signed, HTTP-only session cookie. Its server-side database adapter uses the Supabase `service_role` key. It does not map Pamodzi user IDs to Supabase Auth user IDs. Therefore, do not use `auth.uid()` policies as the primary ownership control for this architecture.

The API must authenticate the Pamodzi session and every database operation must constrain records by the authenticated Pamodzi `userId`. Keep the service-role key server-only.

## Required operator actions

1. **Rotate credentials.** Treat every credential previously committed in `.env.local` as exposed. Rotate the Supabase service-role key and any other real secrets in that file. Update Vercel (or the actual deployment host) and local environment variables with the new values. Never paste secret values into issues, chat, or commits.
2. **Remove the tracked environment file.** The repository ignores `.env*`, but ignore rules do not untrack a file already committed. Remove `.env.local` from the repository after confirming production secrets are configured in the deployment environment. Removing the latest copy does not remove old copies from Git history.
3. **Review Git history.** After rotating secrets, coordinate a history rewrite to purge old environment-file blobs. This changes commit IDs and requires a coordinated force-push; do not do it while collaborators are pushing.
4. **Review database hardening before applying it.** The updated SQL scripts revoke direct `anon` and `authenticated` table privileges only for the ten Pamodzi application tables listed in the scripts, and enable RLS on those tables. They do not alter unrelated public-schema tables or sequences. Confirm the live table list and every direct Supabase client/integration before running. Take a backup, apply only after review, and verify grants and RLS state. No SQL has been applied by this repository work.
5. **Configure deployment secrets.** Set a cryptographically random `PAMODZI_SESSION_SECRET` of at least 32 characters in the production environment. Redeploy after changing secrets.
6. **Use a shared rate limiter.** The repository now scopes login and registration limits by the hosting proxy's `x-real-ip` value and periodically removes expired local buckets. This reduces accidental global lockouts and unbounded map growth, but the limiter is still process-local and is not a reliable distributed control on serverless hosting. Use a shared store (for example, a managed Redis-compatible service) before relying on rate limits for production abuse protection.

## Application-level ownership checks

Application logging recursively redacts common personal-data fields in structured context/metadata and records request paths without query strings. Error logs now use a generic message and omit raw stack/details/hints, and direct database console logs no longer print raw provider errors. Review new log fields before adding them.

Database write helpers now verify that referenced properties and tenants belong to the authenticated Pamodzi user before creating tenants, units, payments, or maintenance issues. Unit-to-tenant assignments are also checked against the unit's property. These are application checks because the service-role client bypasses Supabase RLS. The API route audit found owner filters on reads, updates, deletes, payment confirmation, and notification changes. Automated cross-account tests are still required before merge. A GitHub Actions workflow now runs dependency installation, ESLint, TypeScript checking, and a production build on pull requests; those checks must complete successfully.

Session revocation remains process-local. Logging out deletes the browser cookie, but a copied signed session token is not guaranteed to be revoked across serverless instances before its expiry. A persistent shared session/revocation store is a separate follow-up.

## Important limitation
The repository changes alone cannot rotate Supabase keys, change the live database, update Vercel environment variables, or erase secrets from existing Git history. Those steps must be completed in the relevant service dashboards and coordinated with a maintainer.
