CREATE TABLE IF NOT EXISTS website_google_ai_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  website_id UUID NOT NULL,
  requested_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  consented_at TIMESTAMPTZ NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'complete', 'failed')),
  sources JSONB,
  analysis JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '12 months'),
  CHECK (period_end >= period_start),
  FOREIGN KEY (tenant_id, website_id) REFERENCES websites(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS website_google_ai_reports_history
  ON website_google_ai_reports (tenant_id, website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS website_google_ai_reports_expiry
  ON website_google_ai_reports (expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS website_google_ai_reports_one_running
  ON website_google_ai_reports (tenant_id, website_id)
  WHERE status = 'running';

ALTER TABLE website_google_ai_reports ENABLE ROW LEVEL SECURITY;
