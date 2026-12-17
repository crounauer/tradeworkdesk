CREATE TABLE IF NOT EXISTS website_technical_crawl_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL UNIQUE REFERENCES websites(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  next_allowed_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),
  pages_crawled INTEGER NOT NULL DEFAULT 0,
  pages_discovered INTEGER NOT NULL DEFAULT 0,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  result JSONB,
  error TEXT,
  lock_token UUID,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_technical_crawl_jobs_pending
  ON website_technical_crawl_jobs (status, locked_until, requested_at);

DROP TRIGGER IF EXISTS set_website_technical_crawl_jobs_updated_at ON website_technical_crawl_jobs;
CREATE TRIGGER set_website_technical_crawl_jobs_updated_at
  BEFORE UPDATE ON website_technical_crawl_jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE website_technical_crawl_jobs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION request_website_technical_crawl(
  p_website_id UUID,
  p_tenant_id UUID
)
RETURNS TABLE (
  id UUID,
  status TEXT,
  mode TEXT,
  requested_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  next_allowed_at TIMESTAMPTZ,
  pages_crawled INTEGER,
  pages_discovered INTEGER,
  progress INTEGER,
  result JSONB,
  error TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  job website_technical_crawl_jobs%ROWTYPE;
  inserted BOOLEAN := FALSE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM websites w
    WHERE w.id = p_website_id AND w.tenant_id = p_tenant_id AND w.status = 'published'
  ) THEN
    RAISE EXCEPTION 'Published website not found';
  END IF;

  INSERT INTO website_technical_crawl_jobs (
    website_id, tenant_id, status, requested_at, next_allowed_at
  ) VALUES (
    p_website_id, p_tenant_id, 'queued', now(), now() + interval '24 hours'
  )
  ON CONFLICT (website_id) DO NOTHING;
  inserted := FOUND;

  SELECT * INTO job
  FROM website_technical_crawl_jobs
  WHERE website_id = p_website_id
  FOR UPDATE;

  IF inserted THEN
    mode := 'queued';
  ELSIF job.status IN ('queued', 'running') THEN
    mode := 'in_progress';
  ELSIF job.status = 'succeeded' AND job.completed_at >= now() - interval '24 hours' THEN
    mode := 'cached';
  ELSIF job.requested_at >= now() - interval '24 hours' THEN
    mode := 'rate_limited';
  ELSE
    UPDATE website_technical_crawl_jobs SET
      tenant_id = p_tenant_id,
      status = 'queued',
      requested_at = now(),
      started_at = NULL,
      completed_at = NULL,
      next_allowed_at = now() + interval '24 hours',
      pages_crawled = 0,
      pages_discovered = 0,
      progress = 0,
      result = NULL,
      error = NULL,
      lock_token = NULL,
      locked_until = NULL
    WHERE website_technical_crawl_jobs.id = job.id
    RETURNING * INTO job;
    mode := 'queued';
  END IF;

  RETURN QUERY SELECT
    job.id, job.status, mode, job.requested_at, job.started_at, job.completed_at,
    job.next_allowed_at, job.pages_crawled, job.pages_discovered, job.progress,
    job.result, job.error;
END;
$$;

REVOKE ALL ON FUNCTION request_website_technical_crawl(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION request_website_technical_crawl(UUID, UUID) TO service_role;
