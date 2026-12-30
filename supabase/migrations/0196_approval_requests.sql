-- Work an assistant has prepared, waiting for a person to approve or reject it.
-- Each row also serves as the record of who asked, who decided and what happened.
CREATE TABLE IF NOT EXISTS public.approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  -- No foreign key: the record must survive if the job is later deleted.
  entity_id UUID NOT NULL,
  -- Exactly what the approver was shown, and a hash of it. Approval is refused
  -- if working it out again gives a different hash.
  preview JSONB NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- The assistant's OAuth client, or null when requested directly.
  requested_client_id TEXT,
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  result JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_requests_action_check CHECK (action IN ('create_job_invoice')),
  CONSTRAINT approval_requests_status_check CHECK (
    status IN ('pending', 'approved', 'completed', 'rejected', 'outdated', 'expired', 'failed')
  )
);

-- Repeated requests for the same job must not queue up twice.
CREATE UNIQUE INDEX IF NOT EXISTS approval_requests_one_pending_idx
  ON public.approval_requests (tenant_id, action, entity_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS approval_requests_tenant_created_idx
  ON public.approval_requests (tenant_id, created_at DESC);

-- Only the API may use this table, so approvals cannot be forged through the database API.
ALTER TABLE public.approval_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.approval_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.approval_requests TO service_role;
