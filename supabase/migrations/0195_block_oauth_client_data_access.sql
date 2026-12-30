-- AI assistants sign in through Supabase's OAuth server. Their tokens use the
-- normal `authenticated` role, so without this they could skip the TradeWorkDesk
-- API and use the database and storage APIs directly with the user's access.
-- Apply this BEFORE enabling the OAuth server.
--
-- To undo:
--   ALTER ROLE authenticator RESET pgrst.db_pre_request;
--   NOTIFY pgrst, 'reload config';
--   DROP POLICY IF EXISTS block_oauth_clients ON storage.objects;

-- Only one pre-request function can be active, so stop rather than replace another.
DO $$
DECLARE
  existing text;
BEGIN
  SELECT split_part(setting, '=', 2)
    INTO existing
    FROM pg_db_role_setting s
    JOIN pg_roles r ON r.oid = s.setrole
    CROSS JOIN LATERAL unnest(s.setconfig) AS setting
   WHERE r.rolname = 'authenticator'
     AND setting LIKE 'pgrst.db_pre_request=%'
   LIMIT 1;

  IF existing IS NOT NULL AND existing <> 'public.reject_oauth_client_requests' THEN
    RAISE EXCEPTION 'A different pre-request function is already set: %', existing;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.reject_oauth_client_requests()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id') IS NOT NULL THEN
    RAISE EXCEPTION 'Assistant tokens cannot access the database API'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

-- This runs as the caller on every database API request, so every API role needs it.
GRANT EXECUTE ON FUNCTION public.reject_oauth_client_requests() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.reject_oauth_client_requests';
NOTIFY pgrst, 'reload config';

-- Storage does not use the pre-request function.
DROP POLICY IF EXISTS block_oauth_clients ON storage.objects;
CREATE POLICY block_oauth_clients ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT auth.jwt() ->> 'client_id') IS NULL)
  WITH CHECK ((SELECT auth.jwt() ->> 'client_id') IS NULL);
