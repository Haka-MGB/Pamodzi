-- Pamodzi database access hardening
-- This application authenticates users with its own signed HTTP-only session
-- cookie and performs database access only from the server with the Supabase
-- service_role key. It does NOT use Supabase Auth user identities.
--
-- Run in the Supabase SQL Editor after confirming the project and taking a
-- database backup. Do not put the service_role key in browser/client code.
--
-- The service_role key bypasses RLS. These statements remove direct table
-- access from anon/authenticated API roles and keep the server role's access.

BEGIN;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

ALTER TABLE IF EXISTS public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.revenue_data ENABLE ROW LEVEL SECURITY;

-- This application table is optional in some deployments.
DO $$
BEGIN
  IF to_regclass('public.maintenance_issues') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.maintenance_issues ENABLE ROW LEVEL SECURITY';
  END IF;
END
$$;

COMMIT;

-- Verification: these application tables should have no policies granting
-- anon/authenticated access. service_role is intentionally privileged.
SELECT schemaname, tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
