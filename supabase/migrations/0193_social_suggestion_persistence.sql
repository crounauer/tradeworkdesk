CREATE TABLE IF NOT EXISTS public.social_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
  is_platform_scope BOOLEAN NOT NULL DEFAULT false,
  generation_id UUID NOT NULL,
  suggestion_index INTEGER NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  content TEXT NOT NULL,
  image_url TEXT,
  credits_used NUMERIC(10, 2) NOT NULL DEFAULT 0,
  credit_value_gbp NUMERIC(10, 2),
  generation_credits_used NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_by_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT social_suggestions_scope_check CHECK (
    (is_platform_scope AND tenant_id IS NULL)
    OR (NOT is_platform_scope AND tenant_id IS NOT NULL)
  ),
  CONSTRAINT social_suggestions_status_check CHECK (
    status IN ('pending', 'used', 'scheduled', 'replaced')
  )
);

CREATE INDEX IF NOT EXISTS social_suggestions_tenant_pending_idx
  ON public.social_suggestions (tenant_id, suggestion_index)
  WHERE status = 'pending' AND is_platform_scope = false;

CREATE INDEX IF NOT EXISTS social_suggestions_platform_pending_idx
  ON public.social_suggestions (suggestion_index)
  WHERE status = 'pending' AND is_platform_scope = true;

ALTER TABLE public.social_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.social_suggestions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.social_suggestions TO service_role;
