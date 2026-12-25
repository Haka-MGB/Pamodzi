# Pamodzi security hardening runbook

## Architecture assumptions
Pamodzi currently uses a custom HMAC-signed, HTTP-only session cookie. Its server-side database adapter uses the Supabase `service_role` key. It does not map Pamodzi user IDs to Supabase Auth user IDs. Therefore, do not use `auth.uid()` policies as the primary ownership control for this architecture.

The API must authenticate the Pamodzi session and every database operation must constrain records by the authenticated Pamodzi `userId`. Keep the service-role key server-only.

## Required operator actions

1. **Rotate credentials.** Treat every credential previously committed in `.env.local` as exposed. Rotate the Supabase service-role key and any other real secrets in that file. Update Vercel (or the actual deployment host) and local environment variables with the new values. Never paste secret values into issues, chat, or commits.
2. **Remove the tracked environment file.** The repository ignores `.env*`, but ignore rules do not untrack a file already committed. Remove `.env.local` from the repository after confirming production secrets are configured in the deployment environment. Removing the latest copy does not remove old copies from Git history.
3. **Review Git history.** After rotating secrets, coordinate a history rewrite to purge old environment-file blobs. This changes commit IDs and requires a coordinated force-push; do not do it while collaborators are pushing.
4. **Apply database hardening.** Review and run the updated `supabase-rls-policies.sql` in the correct Supabase project. Take a backup first. Verify the resulting grants and RLS state with the included queries.
5. **Configure deployment secrets.** Set a cryptographically random `PAMODZI_SESSION_SECRET` of at least 32 characters in the production environment. Redeploy after changing secrets.
6. **Use a shared rate limiter.** The current in-memory limiter is process-local and is not a reliable distributed control on serverless hosting. Use a shared store (for example, a managed Redis-compatible service) before relying on rate limits for production abuse protection.

## Important limitation
The repository changes alone cannot rotate Supabase keys, change the live database, update Vercel environment variables, or erase secrets from existing Git history. Those steps must be completed in the relevant service dashboards and coordinated with a maintainer.
