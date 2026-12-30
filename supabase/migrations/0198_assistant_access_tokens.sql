-- AI assistants now hold a TradeWorkDesk pass instead of a Supabase login.
-- The pass only works on the assistant endpoint, survives signing out of the
-- web app, and is not cut off by Supabase's limit on sessions without two-factor.

-- 0197 created assistant_connections in a different shape. No released code used
-- it. The column check means running this again never removes live connections.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'assistant_connections' AND column_name = 'code_hash'
  ) THEN
    DROP TABLE public.assistant_connections;
  END IF;
END
$$;

-- A two-factor verified user's approval, waiting for the assistant to finish connecting.
CREATE TABLE IF NOT EXISTS public.assistant_approvals (
  -- Hash of the one-time sign-in code.
  code_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.assistant_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  -- Whether a two-factor verified session approved this exact connection.
  two_factor BOOLEAN NOT NULL,
  -- Only hashes are stored, so reading this table does not give access.
  access_hash TEXT NOT NULL UNIQUE,
  access_expires_at TIMESTAMPTZ NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at TIMESTAMPTZ NOT NULL,
  -- The renewal token before this one, so its reuse can be spotted.
  previous_refresh_hash TEXT UNIQUE,
  refreshed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_connections_user_idx ON public.assistant_connections (user_id, client_id);

-- Only the API may use these tables.
ALTER TABLE public.assistant_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.assistant_approvals, public.assistant_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.assistant_approvals, public.assistant_connections TO service_role;
