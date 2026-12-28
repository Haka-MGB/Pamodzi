-- Pamodzi rent invoices and landlord payment destinations.
-- All money is stored as integer ngwee to avoid floating-point rounding.
-- Apply this migration to the Supabase project before enabling these endpoints.

CREATE TABLE IF NOT EXISTS public.tenant_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tenant_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.tenant_accounts(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT REFERENCES public.tenants(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','ended')),
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(account_id, tenant_id)
);

CREATE TABLE IF NOT EXISTS public.landlord_codes (
  owner_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_links_account_status
  ON public.tenant_links(account_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_links_owner_status
  ON public.tenant_links(owner_id, status);

CREATE TABLE IF NOT EXISTS public.tenant_payment_txns (
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  txn TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(owner_id, txn)
);

CREATE TABLE IF NOT EXISTS public.landlord_payment_settings (
  owner_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  collection_mode TEXT NOT NULL DEFAULT 'direct' CHECK (collection_mode IN ('direct','pamodzi')),
  destination_type TEXT NOT NULL DEFAULT 'mobile_money' CHECK (destination_type IN ('mobile_money','bank')),
  provider TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.rent_invoices (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  due_date DATE,
  currency TEXT NOT NULL DEFAULT 'ZMW' CHECK (currency = 'ZMW'),
  rent_minor BIGINT NOT NULL CHECK (rent_minor >= 0),
  total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('draft','issued','partially_paid','paid','void')),
  notes TEXT NOT NULL DEFAULT '',
  issued_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_id, tenant_id, period)
);

CREATE INDEX IF NOT EXISTS idx_rent_invoices_tenant_period
  ON public.rent_invoices(tenant_id, period);
CREATE INDEX IF NOT EXISTS idx_rent_invoices_owner_status
  ON public.rent_invoices(owner_id, status);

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

CREATE TABLE IF NOT EXISTS public.invoice_payment_submissions (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES public.rent_invoices(id) ON DELETE RESTRICT,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  method TEXT NOT NULL,
  transaction_reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  rejection_reason TEXT NOT NULL DEFAULT '',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_payment_reference_unique
  ON public.invoice_payment_submissions(owner_id, upper(transaction_reference))
  WHERE transaction_reference <> '';
CREATE INDEX IF NOT EXISTS idx_invoice_payment_invoice_status
  ON public.invoice_payment_submissions(invoice_id, status);

-- These tables are accessed only through trusted server routes using the
-- Supabase service role. Never expose service-role credentials to either app.
ALTER TABLE public.landlord_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_payment_txns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landlord_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_payment_submissions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.landlord_codes, public.tenant_accounts, public.tenant_links, public.tenant_payment_txns,
  public.landlord_payment_settings, public.rent_invoices, public.rent_invoice_items,
  public.invoice_payment_submissions FROM anon, authenticated;
GRANT ALL ON public.landlord_codes, public.tenant_accounts, public.tenant_links, public.tenant_payment_txns,
  public.landlord_payment_settings, public.rent_invoices, public.rent_invoice_items,
  public.invoice_payment_submissions TO service_role;


-- Serialize invoice payment reservations and confirmations to prevent concurrent
-- submissions or confirmations from exceeding the amount requested.
CREATE OR REPLACE FUNCTION public.pamodzi_submit_invoice_payment(
  p_id TEXT,
  p_invoice_id TEXT,
  p_owner_id TEXT,
  p_tenant_id TEXT,
  p_amount_minor BIGINT,
  p_method TEXT,
  p_transaction_reference TEXT
) RETURNS TEXT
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
     AND status IN ('issued', 'partially_paid')
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVOICE_NOT_AVAILABLE';
  END IF;

  SELECT COALESCE(SUM(amount_minor), 0) INTO reserved_minor
    FROM public.invoice_payment_submissions
   WHERE invoice_id = p_invoice_id
     AND status IN ('pending', 'confirmed');

  IF p_amount_minor <= 0 OR reserved_minor + p_amount_minor > invoice_row.total_minor THEN
    RAISE EXCEPTION 'PAYMENT_EXCEEDS_BALANCE';
  END IF;

  INSERT INTO public.invoice_payment_submissions (
    id, invoice_id, owner_id, tenant_id, amount_minor, method,
    transaction_reference, status
  ) VALUES (
    p_id, p_invoice_id, p_owner_id, p_tenant_id, p_amount_minor, p_method,
    p_transaction_reference, 'pending'
  );

  RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.pamodzi_confirm_invoice_payment(
  p_payment_id TEXT,
  p_owner_id TEXT
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  payment_row public.invoice_payment_submissions%ROWTYPE;
  invoice_row public.rent_invoices%ROWTYPE;
  confirmed_minor BIGINT;
  next_status TEXT;
BEGIN
  SELECT * INTO payment_row
    FROM public.invoice_payment_submissions
   WHERE id = p_payment_id AND owner_id = p_owner_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;

  SELECT * INTO invoice_row
    FROM public.rent_invoices
   WHERE id = payment_row.invoice_id AND owner_id = p_owner_id
   FOR UPDATE;

  IF NOT FOUND OR invoice_row.status = 'void' THEN
    RAISE EXCEPTION 'INVOICE_NOT_AVAILABLE';
  END IF;

  UPDATE public.invoice_payment_submissions
     SET status = 'confirmed', confirmed_at = NOW(), updated_at = NOW()
   WHERE id = p_payment_id AND owner_id = p_owner_id AND status = 'pending';

  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_ALREADY_REVIEWED'; END IF;

  SELECT COALESCE(SUM(amount_minor), 0) INTO confirmed_minor
    FROM public.invoice_payment_submissions
   WHERE invoice_id = payment_row.invoice_id AND status = 'confirmed';

  IF confirmed_minor > invoice_row.total_minor THEN
    RAISE EXCEPTION 'PAYMENT_EXCEEDS_BALANCE';
  END IF;

  next_status := CASE WHEN confirmed_minor >= invoice_row.total_minor THEN 'paid' ELSE 'partially_paid' END;
  UPDATE public.rent_invoices SET status = next_status, updated_at = NOW()
   WHERE id = payment_row.invoice_id AND owner_id = p_owner_id;

  RETURN next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.pamodzi_submit_invoice_payment(TEXT,TEXT,TEXT,TEXT,BIGINT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pamodzi_confirm_invoice_payment(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pamodzi_submit_invoice_payment(TEXT,TEXT,TEXT,TEXT,BIGINT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.pamodzi_confirm_invoice_payment(TEXT,TEXT) TO service_role;
