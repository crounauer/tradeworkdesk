-- Run only against an empty, disposable PostgreSQL database as its owner:
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/tenant_authorization.sql
BEGIN;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;

CREATE TABLE public.profiles (id uuid PRIMARY KEY, tenant_id uuid, role text);
CREATE TABLE public.company_settings (id uuid PRIMARY KEY, tenant_id uuid, name text);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles, public.company_settings TO authenticated;
GRANT UPDATE (role, tenant_id) ON public.profiles TO authenticated;
GRANT INSERT (id, role, tenant_id) ON public.profiles TO authenticated;
GRANT ALL ON public.profiles, public.company_settings TO service_role;
CREATE POLICY profiles_tenant_update ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE POLICY legacy_broad_company_select ON public.company_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY legacy_broad_company_update ON public.company_settings FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

INSERT INTO public.profiles VALUES
  ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'admin'),
  ('00000000-0000-0000-0000-000000000003', NULL, 'super_admin'),
  ('00000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'technician');
INSERT INTO public.company_settings VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'tenant one'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'tenant two');

\ir ../migrations/0192_tenant_authorization_hardening.sql
-- Reapplying must be safe.
\ir ../migrations/0192_tenant_authorization_hardening.sql

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE affected integer;
BEGIN
  IF has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.profiles', 'tenant_id', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.profiles', 'role', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated retains profile write privilege';
  END IF;
  BEGIN
    UPDATE public.profiles SET role = 'super_admin' WHERE id = auth.uid();
    RAISE EXCEPTION 'profile role escalation was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF (SELECT count(*) FROM public.company_settings) <> 1 THEN
    RAISE EXCEPTION 'tenant admin can read another tenant';
  END IF;
  UPDATE public.company_settings SET name = 'own' WHERE tenant_id = '10000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'tenant admin cannot update own settings'; END IF;
  UPDATE public.company_settings SET name = 'other' WHERE tenant_id = '10000000-0000-0000-0000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'tenant admin updated another tenant'; END IF;
  BEGIN
    UPDATE public.company_settings SET tenant_id = '10000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'tenant admin moved settings into another tenant';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.company_settings VALUES
      ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'not allowed');
    RAISE EXCEPTION 'tenant admin inserted settings for another tenant';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
DO $$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.company_settings) <> 1 THEN
    RAISE EXCEPTION 'technician cannot read only their tenant';
  END IF;
  UPDATE public.company_settings SET name = 'not allowed';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'technician updated company settings'; END IF;
END
$$;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.company_settings) <> 2 THEN
    RAISE EXCEPTION 'super admin cannot read all tenants';
  END IF;
END
$$;
RESET ROLE;
SET ROLE service_role;
DO $$
DECLARE affected integer;
BEGIN
  UPDATE public.profiles SET role = 'office_staff' WHERE id = '00000000-0000-0000-0000-000000000004';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'service role cannot update profiles'; END IF;
END
$$;
ROLLBACK;
