-- Pamodzi database access hardening
-- The app authenticates with its own signed HTTP-only cookie and accesses
-- Supabase only from the server with the service_role key. It does not use
-- Supabase Auth identities, so application queries must enforce owner_id.
--
-- Review the listed tables against the live project before running. This
-- script intentionally does not revoke privileges on unrelated public tables
-- or sequences. Back up the database before applying.

BEGIN;

DO $$
DECLARE
  table_name text;
  app_tables text[] := ARRAY[
    'users',
    'properties',
    'units',
    'tenants',
    'payments',
    'issues',
    'notifications',
    'activity',
    'revenue_data',
    'maintenance_issues',
    'tenant_accounts',
    'tenant_links',
    'landlord_codes',
    'tenant_payment_txns',
    'tenant_rate_limits',
    'tenant_account_tokens',
    'tenant_notifications',
    'tenant_documents',
    'tenant_rent_terms',
    'rent_invoices',
    'rent_invoice_items',
    'landlord_payment_settings',
    'landlord_payment_destinations'
  ];
BEGIN
  FOREACH table_name IN ARRAY app_tables LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated', table_name);
      EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO service_role', table_name);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    END IF;
  END LOOP;
END
$$;

COMMIT;

-- Review policies and RLS status after applying.
SELECT schemaname, tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('users','properties','units','tenants','payments','issues','notifications','activity','revenue_data','maintenance_issues','tenant_notifications','rent_invoices','landlord_payment_destinations')
ORDER BY tablename, policyname;

SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('users','properties','units','tenants','payments','issues','notifications','activity','revenue_data','tenant_accounts','tenant_links','rent_invoices','landlord_payment_destinations')
ORDER BY tablename;
