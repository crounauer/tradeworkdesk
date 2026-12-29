-- Profile mutations are performed by the API using the service role. Revoke
-- both table- and column-level grants so older grants cannot bypass this.
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  columns_list text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    INTO columns_list
    FROM pg_attribute
   WHERE attrelid = 'public.profiles'::regclass
     AND attnum > 0
     AND NOT attisdropped;

  IF columns_list IS NOT NULL THEN
    EXECUTE format(
      'REVOKE INSERT (%1$s), UPDATE (%1$s) ON public.profiles FROM PUBLIC, anon, authenticated',
      columns_list
    );
  END IF;
END
$$;

-- This helper only answers whether the current user can access one tenant.
-- SECURITY DEFINER avoids recursive profile RLS when evaluating the policies.
CREATE OR REPLACE FUNCTION public.can_access_company_settings(target_tenant uuid, require_admin boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = (SELECT auth.uid())
       AND (
         p.role = 'super_admin'
         OR (p.tenant_id = target_tenant AND (NOT require_admin OR p.role = 'admin'))
       )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_company_settings(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_company_settings(uuid, boolean) TO authenticated;

DROP POLICY IF EXISTS company_settings_select ON public.company_settings;
DROP POLICY IF EXISTS company_settings_insert ON public.company_settings;
DROP POLICY IF EXISTS company_settings_update ON public.company_settings;
DROP POLICY IF EXISTS company_settings_tenant_read_guard ON public.company_settings;
DROP POLICY IF EXISTS company_settings_tenant_insert_guard ON public.company_settings;
DROP POLICY IF EXISTS company_settings_tenant_update_guard ON public.company_settings;
DROP POLICY IF EXISTS company_settings_tenant_delete_guard ON public.company_settings;

CREATE POLICY company_settings_select ON public.company_settings
  FOR SELECT TO authenticated
  USING (public.can_access_company_settings(tenant_id, false));
CREATE POLICY company_settings_insert ON public.company_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.can_access_company_settings(tenant_id, true));
CREATE POLICY company_settings_update ON public.company_settings
  FOR UPDATE TO authenticated
  USING (public.can_access_company_settings(tenant_id, true))
  WITH CHECK (public.can_access_company_settings(tenant_id, true));

-- Restrictive guards also constrain any differently named permissive policies
-- that may exist in an installation's migration history.
CREATE POLICY company_settings_tenant_read_guard ON public.company_settings
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.can_access_company_settings(tenant_id, false));
CREATE POLICY company_settings_tenant_insert_guard ON public.company_settings
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_access_company_settings(tenant_id, true));
CREATE POLICY company_settings_tenant_update_guard ON public.company_settings
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.can_access_company_settings(tenant_id, true))
  WITH CHECK (public.can_access_company_settings(tenant_id, true));
CREATE POLICY company_settings_tenant_delete_guard ON public.company_settings
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.can_access_company_settings(tenant_id, true));
