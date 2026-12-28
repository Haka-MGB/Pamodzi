BEGIN;

-- Pamodzi business integrity migration
-- IMPORTANT: tenant email/phone/NRC uniqueness assumes one tenant record per
-- identity per account. Do not run until the product tenancy rule is confirmed.
-- If multiple units per tenant or multiple tenants per unit are required, use
-- a tenant-unit junction table instead of these identity uniqueness indexes.
-- Review and back up the database before running. This migration does not
-- delete or rewrite existing records. It stops if existing duplicates prevent
-- the new constraints from being installed.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.properties
    GROUP BY owner_id, lower(btrim(name)), lower(btrim(location)), lower(btrim(type))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate property records exist. Resolve them before applying property uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    GROUP BY owner_id, tenant_id, lower(btrim(ref)), amount, date, lower(btrim(period)), lower(btrim(method))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate payment records exist. Resolve them before applying payment uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.issues
    GROUP BY owner_id, tenant_id, lower(btrim(title)), lower(btrim(description)), lower(btrim(unit)), lower(btrim(category)), date
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate maintenance issues exist. Resolve them before applying issue uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.units
    GROUP BY owner_id, property_id, lower(btrim(unit_name))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate unit names exist within a property. Resolve them before applying Pamodzi unit uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants
    WHERE btrim(email) <> ''
    GROUP BY owner_id, lower(btrim(email))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate tenant email addresses exist. Resolve them before applying tenant uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants
    WHERE btrim(phone) <> ''
    GROUP BY owner_id, regexp_replace(btrim(phone), '[[:space:]()-]', '', 'g')
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate tenant phone numbers exist after normalisation. Resolve them before applying tenant uniqueness.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants
    WHERE btrim(nrc) <> ''
    GROUP BY owner_id, upper(btrim(nrc))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate tenant NRC values exist. Resolve them before applying tenant uniqueness.';
  END IF;
END
$$;

DROP INDEX IF EXISTS public.idx_tenants_owner_email_unique;
CREATE UNIQUE INDEX idx_tenants_owner_email_unique
  ON public.tenants(owner_id, lower(btrim(email)))
  WHERE btrim(email) <> '';

DROP INDEX IF EXISTS public.idx_tenants_owner_phone_unique;
CREATE UNIQUE INDEX idx_tenants_owner_phone_unique
  ON public.tenants(owner_id, regexp_replace(btrim(phone), '[[:space:]()-]', '', 'g'))
  WHERE btrim(phone) <> '';

DROP INDEX IF EXISTS public.idx_tenants_owner_nrc_unique;
CREATE UNIQUE INDEX idx_tenants_owner_nrc_unique
  ON public.tenants(owner_id, upper(btrim(nrc)))
  WHERE btrim(nrc) <> '';

DROP INDEX IF EXISTS public.idx_properties_unique_record;
CREATE UNIQUE INDEX idx_properties_unique_record
  ON public.properties(owner_id, lower(btrim(name)), lower(btrim(location)), lower(btrim(type)));

DROP INDEX IF EXISTS public.idx_payments_unique_record;
CREATE UNIQUE INDEX idx_payments_unique_record
  ON public.payments(owner_id, tenant_id, lower(btrim(ref)), amount, date, lower(btrim(period)), lower(btrim(method)));

DROP INDEX IF EXISTS public.idx_issues_unique_record;
CREATE UNIQUE INDEX idx_issues_unique_record
  ON public.issues(owner_id, tenant_id, lower(btrim(title)), lower(btrim(description)), lower(btrim(unit)), lower(btrim(category)), date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_units_owner_property_unit_name_unique
  ON public.units(owner_id, property_id, lower(btrim(unit_name)));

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
    SELECT COUNT(*) INTO existing_units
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
    SELECT COUNT(*) INTO existing_units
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

COMMIT;
