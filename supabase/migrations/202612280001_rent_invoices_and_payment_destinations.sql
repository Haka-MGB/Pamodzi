-- Pamodzi consolidated tenant, invoice and payment-destination migration.
-- Additive and idempotent: safe to run again on the same database.
-- All invoice money is stored as integer ngwee to avoid rounding drift.
-- Run this only against a reviewed, backed-up (non-production first) database.

-- ─── Tenant accounts and landlord connections ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.tenant_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.tenant_accounts
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pending_email TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS tenant_accounts_pending_email_unique
  ON public.tenant_accounts(lower(pending_email)) WHERE pending_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.landlord_codes (
  owner_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tenant_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.tenant_accounts(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT REFERENCES public.tenants(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','ended')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status NOT IN ('approved','ended') OR tenant_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_links_one_pending
  ON public.tenant_links(account_id, owner_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS tenant_links_one_account_per_tenant
  ON public.tenant_links(tenant_id) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS idx_tenant_links_account_status
  ON public.tenant_links(account_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_links_owner_status
  ON public.tenant_links(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_links_owner_tenant
  ON public.tenant_links(owner_id, tenant_id, status);

-- Duplicate payment protection: the primary key insert is atomic, so two
-- simultaneous submissions of the same transaction ID cannot both succeed.
CREATE TABLE IF NOT EXISTS public.tenant_payment_txns (
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  txn TEXT NOT NULL,
  PRIMARY KEY(owner_id, txn)
);

-- Shared rate limiting for serverless instances.
CREATE TABLE IF NOT EXISTS public.tenant_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
CREATE OR REPLACE FUNCTION public.pamodzi_rate_hit(p_key TEXT, p_limit INTEGER, p_seconds INTEGER)
RETURNS BOOLEAN LANGUAGE sql SET search_path = public AS $$
  INSERT INTO tenant_rate_limits AS r (key, count, reset_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_seconds))
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.count + 1 END,
    reset_at = CASE WHEN r.reset_at <= now() THEN EXCLUDED.reset_at ELSE r.reset_at END
  RETURNING count <= p_limit;
$$;
REVOKE ALL ON FUNCTION public.pamodzi_rate_hit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pamodzi_rate_hit(TEXT, INTEGER, INTEGER) TO service_role;

CREATE TABLE IF NOT EXISTS public.tenant_account_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.tenant_accounts(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  target_email TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tenant_account_tokens_account_purpose
  ON public.tenant_account_tokens(account_id, purpose, created_at DESC);

CREATE TABLE IF NOT EXISTS public.tenant_notifications (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.tenant_accounts(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES public.tenant_links(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  dedupe_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tenant_notifications_account_created
  ON public.tenant_notifications(account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_notifications_dedupe_unique
  ON public.tenant_notifications(account_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.tenant_documents (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES public.tenant_links(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  document_type TEXT NOT NULL DEFAULT 'lease',
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tenant_documents_tenant_created
  ON public.tenant_documents(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.tenant_rent_terms (
  tenant_id TEXT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  due_day SMALLINT CHECK (due_day BETWEEN 1 AND 28),
  grace_days SMALLINT NOT NULL DEFAULT 0 CHECK (grace_days BETWEEN 0 AND 60),
  late_fee_amount NUMERIC(12,2) CHECK (late_fee_amount >= 0),
  late_fee_type TEXT CHECK (late_fee_type IN ('fixed', 'percentage')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.issues ADD COLUMN IF NOT EXISTS photo_path TEXT;

-- ─── Rent invoices ─────────────────────────────────────────────────────────
-- Status vocabulary matches the tenant app exactly:
-- pending, partial, paid, overdue, cancelled. Legacy draft values are kept in
-- the constraint so an earlier draft migration cannot brick inserts, and are
-- normalised immediately after creation.
CREATE TABLE IF NOT EXISTS public.rent_invoices (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  due_date DATE,
  currency TEXT NOT NULL DEFAULT 'ZMW' CHECK (currency = 'ZMW'),
  rent_minor BIGINT NOT NULL CHECK (rent_minor >= 0),
  total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','partial','paid','overdue','cancelled','issued','partially_paid','void')),
  notes TEXT NOT NULL DEFAULT '',
  late_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (late_fee_minor >= 0),
  cancellation_reason TEXT NOT NULL DEFAULT '',
  cancelled_at TIMESTAMPTZ,
  issued_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_id, tenant_id, period)
);
-- One invoice per tenancy and billing period; this unique constraint also
-- keeps the recurring generator idempotent when it races with manual creation.
CREATE INDEX IF NOT EXISTS idx_rent_invoices_tenant_period
  ON public.rent_invoices(tenant_id, period);
CREATE INDEX IF NOT EXISTS idx_rent_invoices_owner_status
  ON public.rent_invoices(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_rent_invoices_due_status
  ON public.rent_invoices(status, due_date);
UPDATE public.rent_invoices SET status = 'pending'    WHERE status = 'issued';
UPDATE public.rent_invoices SET status = 'partial'    WHERE status = 'partially_paid';
UPDATE public.rent_invoices SET status = 'cancelled'  WHERE status = 'void';

CREATE TABLE IF NOT EXISTS public.rent_invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES public.rent_invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rent_invoice_items_invoice
  ON public.rent_invoice_items(invoice_id, position);

-- The payments ledger carries the invoice link directly, which keeps receipts,
-- proof uploads and the rejection workflow on a single record per submission.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS proof_path TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invoice_id TEXT REFERENCES public.rent_invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS confirmed_amount DECIMAL(12,2);
CREATE INDEX IF NOT EXISTS idx_payments_invoice_status
  ON public.payments(invoice_id, status);

-- Retire draft-branch artifacts if the earlier draft migration was applied.
DROP TABLE IF EXISTS public.invoice_payment_submissions;
DROP FUNCTION IF EXISTS public.pamodzi_submit_invoice_payment(TEXT,TEXT,TEXT,TEXT,BIGINT,TEXT,TEXT);
DROP FUNCTION IF EXISTS public.pamodzi_confirm_invoice_payment(TEXT,TEXT);

-- ─── Landlord payment destinations ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.landlord_payment_settings (
  owner_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  collection_mode TEXT NOT NULL DEFAULT 'direct' CHECK (collection_mode IN ('direct','pamodzi')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.landlord_payment_settings
  ADD COLUMN IF NOT EXISTS collection_mode TEXT NOT NULL DEFAULT 'direct';

CREATE TABLE IF NOT EXISTS public.landlord_payment_destinations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'manual' CHECK (type IN ('manual','automated')),
  provider TEXT NOT NULL,
  account_name TEXT NOT NULL,
  account_number TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_destinations_owner
  ON public.landlord_payment_destinations(owner_id, position);

-- If the draft migration stored a destination inside the settings row, copy
-- it into the destinations table before removing those legacy columns.
DO $$
DECLARE
  legacy_count INTEGER;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'landlord_payment_settings'
      AND column_name = 'account_number'
  ) THEN
    INSERT INTO public.landlord_payment_destinations
      (id, owner_id, type, provider, account_name, account_number, instructions, position)
    SELECT 'dest_' || md5(owner_id || ':' || account_number),
           owner_id, 'manual',
           COALESCE(NULLIF(provider, ''), 'Bank Transfer'),
           COALESCE(NULLIF(account_name, ''), 'Landlord account'),
           COALESCE(NULLIF(account_number, ''), ''),
           COALESCE(instructions, ''), 0
    FROM public.landlord_payment_settings
    WHERE COALESCE(account_number, '') <> ''
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS legacy_count = ROW_COUNT;
    RAISE NOTICE 'carried % legacy destination row(s) into landlord_payment_destinations', legacy_count;
    ALTER TABLE public.landlord_payment_settings
      DROP COLUMN IF EXISTS destination_type,
      DROP COLUMN IF EXISTS provider,
      DROP COLUMN IF EXISTS account_name,
      DROP COLUMN IF EXISTS account_number,
      DROP COLUMN IF EXISTS instructions;
  END IF;
END $$;

-- ─── Access control ───────────────────────────────────────────────────────
-- Both the landlord portal and the tenant app reach this database only through
-- server routes holding the service-role key. RLS is therefore enabled on every
-- new table and no policies or grants are added for anon/authenticated: those
-- roles can read nothing. Landlord/tenant isolation is enforced in the routes
-- (landlord session cookie or signed tenant token, plus owner_id/tenant_id
-- scoping) and re-enforced by the WHERE clauses of the functions below.
ALTER TABLE public.tenant_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landlord_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_payment_txns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_account_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rent_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landlord_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landlord_payment_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_invoice_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tenant_accounts, public.landlord_codes, public.tenant_links,
  public.tenant_payment_txns, public.tenant_rate_limits, public.tenant_account_tokens,
  public.tenant_notifications, public.tenant_documents, public.tenant_rent_terms,
  public.landlord_payment_settings, public.landlord_payment_destinations,
  public.rent_invoices, public.rent_invoice_items
  FROM anon, authenticated;
GRANT ALL ON public.tenant_accounts, public.landlord_codes, public.tenant_links,
  public.tenant_payment_txns, public.tenant_rate_limits, public.tenant_account_tokens,
  public.tenant_notifications, public.tenant_documents, public.tenant_rent_terms,
  public.landlord_payment_settings, public.landlord_payment_destinations,
  public.rent_invoices, public.rent_invoice_items
  TO service_role;

-- Private storage buckets; only server routes with the service role sign URLs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('tenant-uploads', 'tenant-uploads', FALSE, 5242880,
   ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('tenant-documents', 'tenant-documents', FALSE, 10485760,
   ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ─── Atomic invoice payment submission and confirmation ────────────────────
CREATE OR REPLACE FUNCTION public.pamodzi_submit_invoice_payment(
  p_payment_id TEXT,
  p_invoice_id TEXT,
  p_owner_id TEXT,
  p_tenant_id TEXT,
  p_amount_minor BIGINT,
  p_method TEXT,
  p_transaction_reference TEXT,
  p_tenant_name TEXT,
  p_unit TEXT,
  p_period TEXT,
  p_date TEXT,
  p_ref TEXT
) RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  invoice_row public.rent_invoices%ROWTYPE;
  reserved_minor BIGINT;
BEGIN
  SELECT * INTO invoice_row
    FROM public.rent_invoices
   WHERE id = p_invoice_id
     AND owner_id = p_owner_id
     AND tenant_id = p_tenant_id
     AND status IN ('pending', 'partial', 'overdue')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVOICE_NOT_AVAILABLE';
  END IF;
  -- Pending and confirmed payments both reserve the invoice balance, so two
  -- simultaneous submissions cannot together overbook the remaining amount.
  SELECT COALESCE(SUM(ROUND(
           CASE WHEN status = 'paid' THEN COALESCE(confirmed_amount, amount)
                ELSE amount END * 100)), 0) INTO reserved_minor
    FROM public.payments
   WHERE invoice_id = p_invoice_id
     AND status IN ('pending', 'paid');
  IF p_amount_minor <= 0
     OR reserved_minor + p_amount_minor > invoice_row.total_minor THEN
    RAISE EXCEPTION 'PAYMENT_EXCEEDS_BALANCE';
  END IF;
  INSERT INTO public.payments (
    id, owner_id, tenant_id, tenant, unit, amount, method, ref,
    status, date, period, invoice_id
  ) VALUES (
    p_payment_id, p_owner_id, p_tenant_id, p_tenant_name, p_unit,
    ROUND(p_amount_minor / 100.0, 2), p_method, p_ref, 'pending', p_date,
    COALESCE(NULLIF(p_period, ''), invoice_row.period), p_invoice_id
  );
  RETURN invoice_row.total_minor - reserved_minor - p_amount_minor;
END;
$$;

CREATE OR REPLACE FUNCTION public.pamodzi_confirm_invoice_payment(
  p_payment_id TEXT,
  p_owner_id TEXT,
  p_confirmed_minor BIGINT DEFAULT NULL
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  payment_row public.payments%ROWTYPE;
  invoice_row public.rent_invoices%ROWTYPE;
  confirmed_minor BIGINT;
  applied_minor BIGINT;
BEGIN
  SELECT * INTO payment_row
    FROM public.payments
   WHERE id = p_payment_id AND owner_id = p_owner_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF payment_row.status <> 'pending' THEN RAISE EXCEPTION 'PAYMENT_ALREADY_REVIEWED'; END IF;
  applied_minor := COALESCE(p_confirmed_minor, ROUND(payment_row.amount * 100));
  IF applied_minor <= 0 OR applied_minor > ROUND(payment_row.amount * 100) THEN
    RAISE EXCEPTION 'PAYMENT_EXCEEDS_AMOUNT';
  END IF;
  UPDATE public.payments
     SET status = 'paid', confirmed_amount = ROUND(applied_minor / 100.0, 2),
         updated_at = NOW()
   WHERE id = p_payment_id AND owner_id = p_owner_id AND status = 'pending';
  IF payment_row.invoice_id IS NULL THEN
    RETURN 'paid';
  END IF;
  SELECT * INTO invoice_row
    FROM public.rent_invoices
   WHERE id = payment_row.invoice_id AND owner_id = p_owner_id
   FOR UPDATE;
  IF NOT FOUND OR invoice_row.status = 'cancelled' THEN
    RAISE EXCEPTION 'INVOICE_NOT_AVAILABLE';
  END IF;
  SELECT COALESCE(SUM(ROUND(COALESCE(confirmed_amount, amount) * 100)), 0) INTO confirmed_minor
    FROM public.payments
   WHERE invoice_id = payment_row.invoice_id AND status = 'paid';
  UPDATE public.rent_invoices
     SET status = CASE WHEN confirmed_minor >= total_minor THEN 'paid' ELSE 'partial' END,
         updated_at = NOW()
   WHERE id = payment_row.invoice_id AND owner_id = p_owner_id;
  RETURN CASE WHEN confirmed_minor >= invoice_row.total_minor THEN 'paid' ELSE 'partial' END;
END;
$$;

REVOKE ALL ON FUNCTION public.pamodzi_submit_invoice_payment(TEXT,TEXT,TEXT,TEXT,BIGINT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pamodzi_confirm_invoice_payment(TEXT,TEXT,BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pamodzi_submit_invoice_payment(TEXT,TEXT,TEXT,TEXT,BIGINT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.pamodzi_confirm_invoice_payment(TEXT,TEXT,BIGINT) TO service_role;
