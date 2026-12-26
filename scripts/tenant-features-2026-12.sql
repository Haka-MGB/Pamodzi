-- Tenant feature expansion (additive and idempotent).
-- Apply manually to a backed-up Supabase project after reviewing this migration.
-- Never run this against production without an approved maintenance window.

ALTER TABLE public.tenant_accounts
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pending_email TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS tenant_accounts_pending_email_unique
  ON public.tenant_accounts(lower(pending_email)) WHERE pending_email IS NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS proof_path TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS photo_path TEXT;

-- One-time, hashed tokens for email verification and password reset.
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
ALTER TABLE public.tenant_account_tokens ADD COLUMN IF NOT EXISTS target_email TEXT;
CREATE INDEX IF NOT EXISTS tenant_account_tokens_account_purpose
  ON public.tenant_account_tokens(account_id, purpose, created_at DESC);

-- Tenant-owned notification inbox. Landlord notifications remain separate.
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
ALTER TABLE public.tenant_notifications ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_notifications_dedupe_unique
  ON public.tenant_notifications(account_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS tenant_notifications_account_created
  ON public.tenant_notifications(account_id, created_at DESC);

-- Private tenancy documents. Store only storage object paths, never public URLs.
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

-- Rent terms are explicitly configurable; NULL means the landlord has not
-- configured a due day or late fee. The app must not invent either value.
CREATE TABLE IF NOT EXISTS public.tenant_rent_terms (
  tenant_id TEXT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  due_day SMALLINT CHECK (due_day BETWEEN 1 AND 28),
  grace_days SMALLINT NOT NULL DEFAULT 0 CHECK (grace_days BETWEEN 0 AND 60),
  late_fee_amount NUMERIC(12,2) CHECK (late_fee_amount >= 0),
  late_fee_type TEXT CHECK (late_fee_type IN ('fixed', 'percentage')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tenant_account_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rent_terms ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tenant_account_tokens, public.tenant_notifications,
  public.tenant_documents, public.tenant_rent_terms FROM anon, authenticated;
GRANT ALL ON public.tenant_account_tokens, public.tenant_notifications,
  public.tenant_documents, public.tenant_rent_terms TO service_role;

-- Private buckets: application routes use the server-only service role.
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
