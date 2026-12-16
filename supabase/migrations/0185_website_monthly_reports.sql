CREATE TABLE IF NOT EXISTS website_monthly_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  report JSONB,
  generated_at TIMESTAMPTZ,
  email_sent_at TIMESTAMPTZ,
  lock_token UUID,
  locked_until TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (website_id, period_start),
  CHECK (period_end > period_start)
);

CREATE INDEX IF NOT EXISTS idx_website_monthly_reports_tenant_period
  ON website_monthly_reports (tenant_id, website_id, period_start DESC);

CREATE INDEX IF NOT EXISTS idx_website_monthly_reports_pending
  ON website_monthly_reports (next_attempt_at, created_at)
  WHERE email_sent_at IS NULL;

ALTER TABLE website_monthly_reports ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS website_monthly_report_scheduler_state (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  last_enqueued_month DATE NOT NULL
);

ALTER TABLE website_monthly_report_scheduler_state ENABLE ROW LEVEL SECURITY;
