-- Links an AI assistant's connection to the two-factor verified session that
-- approved it. Supabase never marks assistant tokens as two-factor verified, so
-- accounts using two-factor are refused unless their connection is listed here.
CREATE TABLE IF NOT EXISTS public.assistant_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Hash of the one-time sign-in code. Cleared once it has been used.
  code_hash TEXT UNIQUE,
  -- The assistant's Supabase session, set when the code is exchanged.
  session_id UUID UNIQUE,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  code_expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT assistant_connections_state_check CHECK ((code_hash IS NULL) <> (session_id IS NULL))
);

CREATE INDEX IF NOT EXISTS assistant_connections_user_idx ON public.assistant_connections (user_id);

-- Only the API may use this table, so an approval cannot be forged through the database API.
ALTER TABLE public.assistant_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.assistant_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.assistant_connections TO service_role;
