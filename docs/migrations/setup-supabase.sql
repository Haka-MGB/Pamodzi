-- Pamodzi Database Schema for Supabase
-- Clean setup for the app. No hardcoded users are inserted.
-- Create users through the app registration flow only.

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'Landlord',
  location TEXT NOT NULL,
  phone TEXT NOT NULL,
  company TEXT NOT NULL,
  initials TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.properties (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  type TEXT NOT NULL,
  total_units INTEGER NOT NULL DEFAULT 0,
  occupied_units INTEGER NOT NULL DEFAULT 0,
  monthly_revenue DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_unique_record
  ON public.properties(owner_id, lower(btrim(name)), lower(btrim(location)), lower(btrim(type)));

CREATE TABLE IF NOT EXISTS public.tenants (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  initials TEXT NOT NULL,
  unit TEXT NOT NULL,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  property_name TEXT NOT NULL,
  rent DECIMAL(12,2) NOT NULL,
  lease_start TEXT NOT NULL,
  lease_end TEXT NOT NULL,
  status TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  nrc TEXT NOT NULL,
  sex TEXT NOT NULL CHECK (sex IN ('male', 'female')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_owner_email_unique
  ON public.tenants(owner_id, lower(btrim(email))) WHERE btrim(email) <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_owner_phone_unique
  ON public.tenants(owner_id, regexp_replace(btrim(phone), '[[:space:]()-]', '', 'g')) WHERE btrim(phone) <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_owner_nrc_unique
  ON public.tenants(owner_id, upper(btrim(nrc))) WHERE btrim(nrc) <> '';

CREATE TABLE IF NOT EXISTS public.units (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  unit_name TEXT NOT NULL,
  unit_number TEXT,
  floor TEXT,
  bedrooms INTEGER DEFAULT 0,
  bathrooms INTEGER DEFAULT 0,
  square_feet INTEGER,
  rent_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'vacant' CHECK (status IN ('vacant', 'occupied', 'maintenance')),
  tenant_id TEXT REFERENCES public.tenants(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_units_owner_property_unit_name_unique
  ON public.units(owner_id, property_id, lower(btrim(unit_name)));

CREATE TABLE IF NOT EXISTS public.payments (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  tenant TEXT NOT NULL,
  unit TEXT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  method TEXT NOT NULL,
  ref TEXT NOT NULL,
  status TEXT NOT NULL,
  date TEXT NOT NULL,
  period TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_record
  ON public.payments(owner_id, tenant_id, lower(btrim(ref)), amount, date, lower(btrim(period)), lower(btrim(method)));

CREATE TABLE IF NOT EXISTS public.issues (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  tenant TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  unit TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL,
  date TEXT NOT NULL,
  assignee TEXT,
  icon TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_issues_unique_record
  ON public.issues(owner_id, tenant_id, lower(btrim(title)), lower(btrim(description)), lower(btrim(unit)), lower(btrim(category)), date);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  time TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  link TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.activity (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  icon TEXT NOT NULL,
  text TEXT NOT NULL,
  time TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.revenue_data (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  parklands DECIMAL(12,2) NOT NULL,
  ndola DECIMAL(12,2) NOT NULL,
  cbd DECIMAL(12,2) NOT NULL,
  total DECIMAL(12,2) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_properties_owner_id ON public.properties(owner_id);
CREATE INDEX IF NOT EXISTS idx_tenants_owner_id ON public.tenants(owner_id);
CREATE INDEX IF NOT EXISTS idx_tenants_property_id ON public.tenants(property_id);
CREATE INDEX IF NOT EXISTS idx_units_owner_id ON public.units(owner_id);
CREATE INDEX IF NOT EXISTS idx_units_property_id ON public.units(property_id);
CREATE INDEX IF NOT EXISTS idx_units_tenant_id ON public.units(tenant_id);
CREATE INDEX IF NOT EXISTS idx_units_status ON public.units(status);
CREATE INDEX IF NOT EXISTS idx_payments_owner_id ON public.payments(owner_id);
CREATE INDEX IF NOT EXISTS idx_payments_tenant_id ON public.payments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_issues_owner_id ON public.issues(owner_id);
CREATE INDEX IF NOT EXISTS idx_issues_tenant_id ON public.issues(tenant_id);
CREATE INDEX IF NOT EXISTS idx_notifications_owner_id ON public.notifications(owner_id);
CREATE INDEX IF NOT EXISTS idx_activity_owner_id ON public.activity(owner_id);
CREATE INDEX IF NOT EXISTS idx_revenue_data_owner_id ON public.revenue_data(owner_id);

-- No demo account seed. Users are created through the app registration flow.
-- This keeps the database clean and production-safe.

-- Tenant accounts, connections, invoices and payment destinations are created by
-- docs/migrations/202612280001_rent_invoices_and_payment_destinations.sql.
-- Apply that migration after this file on fresh installs; it is additive and
-- idempotent on databases that already have the tables above. Optional
-- hardening for existing databases lives in
-- docs/migrations/202612280002_business_integrity_hardening.sql and
-- docs/migrations/202612280003_access_hardening.sql; after applying the
-- consolidated migration, confirm it with docs/migrations/verify-migration.sql.


-- Keep configured property capacity separate from the number of units created.
-- Capacity is enforced in PostgreSQL so concurrent requests cannot exceed it.
CREATE OR REPLACE FUNCTION public.enforce_pamodzi_unit_capacity_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  property_capacity INTEGER;
  existing_units INTEGER;
BEGIN
  SELECT total_units
    INTO property_capacity
    FROM public.properties
   WHERE id = NEW.property_id
     AND owner_id = NEW.owner_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Property does not belong to this account.'
      USING ERRCODE = '23503';
  END IF;

  IF property_capacity > 0 THEN
    SELECT COUNT(*)
      INTO existing_units
      FROM public.units
     WHERE owner_id = NEW.owner_id
       AND property_id = NEW.property_id;

    IF existing_units >= property_capacity THEN
      RAISE EXCEPTION 'Configured property unit capacity has been reached.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pamodzi_unit_capacity_insert ON public.units;
CREATE TRIGGER trg_pamodzi_unit_capacity_insert
  BEFORE INSERT ON public.units
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_pamodzi_unit_capacity_on_insert();

CREATE OR REPLACE FUNCTION public.enforce_pamodzi_property_capacity_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  existing_units INTEGER;
BEGIN
  IF NEW.total_units IS DISTINCT FROM OLD.total_units AND NEW.total_units > 0 THEN
    SELECT COUNT(*)
      INTO existing_units
      FROM public.units
     WHERE owner_id = NEW.owner_id
       AND property_id = NEW.id;

    IF NEW.total_units < existing_units THEN
      RAISE EXCEPTION 'Configured capacity cannot be lower than the number of existing units.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pamodzi_property_capacity_update ON public.properties;
CREATE TRIGGER trg_pamodzi_property_capacity_update
  BEFORE UPDATE OF total_units ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_pamodzi_property_capacity_update();
