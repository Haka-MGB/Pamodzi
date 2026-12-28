-- Post-migration assertions for the consolidated Pamodzi migration.
-- Run AFTER applying
--   supabase/migrations/202612280001_rent_invoices_and_payment_destinations.sql
-- to a COPY of the database (never production first). Every check raises with
-- VERIFY_FAILED so a failed rehearsal stops loudly instead of passing silently.
-- Safe to run multiple times; it changes no data.

DO $$
DECLARE
  missing_tables TEXT[];
  bad_rls TEXT[];
  missing_functions TEXT[];
  invoice_unique_ok BOOLEAN;
  payments_fk_ok BOOLEAN;
  legacy_statuses INTEGER;
  col TEXT;
BEGIN
  SELECT array_agg(table_name)
    INTO missing_tables
    FROM (VALUES
      ('tenant_accounts'), ('tenant_links'), ('landlord_codes'),
      ('tenant_payment_txns'), ('tenant_rate_limits'), ('tenant_account_tokens'),
      ('tenant_notifications'), ('tenant_documents'), ('tenant_rent_terms'),
      ('rent_invoices'), ('rent_invoice_items'),
      ('landlord_payment_settings'), ('landlord_payment_destinations')
    ) AS expected(table_name)
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = expected.table_name
   );
  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY_FAILED missing tables: %', missing_tables;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'invoice_payment_submissions'
  ) THEN
    RAISE EXCEPTION 'VERIFY_FAILED draft invoice_payment_submissions still exists';
  END IF;

  SELECT string_agg(table_name, ', ')
    INTO bad_rls
    FROM (VALUES
      ('tenant_accounts'), ('tenant_links'), ('tenant_notifications'),
      ('rent_invoices'), ('rent_invoice_items'),
      ('landlord_payment_destinations'), ('tenant_documents')
    ) AS expected(table_name)
   WHERE NOT EXISTS (
     SELECT 1 FROM pg_tables
      WHERE schemaname = 'public' AND tablename = expected.table_name AND rowsecurity
   );
  IF bad_rls IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY_FAILED RLS not enabled on: %', bad_rls;
  END IF;

  SELECT array_agg(routine_name)
    INTO missing_functions
    FROM (VALUES
      ('pamodzi_submit_invoice_payment'),
      ('pamodzi_confirm_invoice_payment'),
      ('pamodzi_rate_hit')
    ) AS expected(routine_name)
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.routines
      WHERE routine_schema = 'public' AND routine_name = expected.routine_name
   );
  IF missing_functions IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY_FAILED missing functions: %', missing_functions;
  END IF;

  SELECT COUNT(*) = 1 INTO invoice_unique_ok
    FROM pg_constraint
   WHERE conrelid = 'public.rent_invoices'::regclass
     AND contype = 'u'
     AND (SELECT COUNT(*) FROM unnest(conkey) k
          JOIN pg_attribute a ON a.attrelid = conrelid AND a.attnum = k
          WHERE a.attname IN ('owner_id', 'tenant_id', 'period')) = 3;
  IF NOT invoice_unique_ok THEN
    RAISE EXCEPTION 'VERIFY_FAILED rent_invoices unique(owner_id, tenant_id, period) constraint missing';
  END IF;

  SELECT COUNT(*) > 0 INTO payments_fk_ok
    FROM pg_constraint
   WHERE conrelid = 'public.payments'::regclass
     AND contype = 'f'
     AND confrelid = 'public.rent_invoices'::regclass;
  IF NOT payments_fk_ok THEN
    RAISE EXCEPTION 'VERIFY_FAILED payments.invoice_id foreign key to rent_invoices missing';
  END IF;

  FOREACH col IN ARRAY ARRAY[
    'invoice_id', 'confirmed_amount', 'proof_path', 'rejection_reason', 'rejected_at'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = col
    ) THEN
      RAISE EXCEPTION 'VERIFY_FAILED payments.% missing', col;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO legacy_statuses
    FROM public.rent_invoices
   WHERE status IN ('issued', 'partially_paid', 'void');
  IF legacy_statuses > 0 THEN
    RAISE EXCEPTION 'VERIFY_FAILED % legacy invoice status rows remain', legacy_statuses;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'landlord_payment_settings'
       AND column_name IN ('provider', 'account_number')
  ) THEN
    RAISE EXCEPTION 'VERIFY_FAILED legacy destination columns still on landlord_payment_settings';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'pamodzi_confirm_invoice_payment'
       AND pg_catalog.pg_get_function_arguments(p.oid) NOT LIKE '%p_confirmed_minor%'
  ) THEN
    RAISE EXCEPTION 'VERIFY_FAILED stale confirm function signature still present';
  END IF;

  RAISE NOTICE 'VERIFY_OK consolidated migration assertions passed';
END $$;
