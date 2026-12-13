-- Enrichment results remain private until a super admin reviews each suggestion.
CREATE TABLE IF NOT EXISTS company_enrichment_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  requested_by UUID NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_company_enrichment_one_active_job
  ON company_enrichment_jobs ((true)) WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS company_enrichment_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES company_enrichment_jobs(id) ON DELETE CASCADE,
  company_number TEXT NOT NULL REFERENCES companies_house_businesses(company_number),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  error TEXT,
  UNIQUE (job_id, company_number)
);
CREATE INDEX IF NOT EXISTS idx_company_enrichment_tasks_company ON company_enrichment_tasks(company_number);
CREATE INDEX IF NOT EXISTS idx_company_enrichment_tasks_job_status ON company_enrichment_tasks(job_id, status);

CREATE TABLE IF NOT EXISTS company_enrichment_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_number TEXT NOT NULL REFERENCES companies_house_businesses(company_number),
  website_url TEXT NOT NULL,
  search_url TEXT NOT NULL,
  search_title TEXT NOT NULL DEFAULT '',
  search_description TEXT NOT NULL DEFAULT '',
  contacts JSONB NOT NULL DEFAULT '[]'::jsonb,
  pages JSONB NOT NULL DEFAULT '[]'::jsonb,
  scrape_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_number, website_url)
);
CREATE INDEX IF NOT EXISTS idx_company_enrichment_candidates_status ON company_enrichment_candidates(status, created_at DESC);

ALTER TABLE company_enrichment_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_enrichment_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_enrichment_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE company_enrichment_jobs, company_enrichment_tasks, company_enrichment_candidates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE company_enrichment_jobs, company_enrichment_tasks, company_enrichment_candidates TO service_role;

CREATE OR REPLACE FUNCTION create_company_enrichment_job(p_requested_by UUID, p_limit INTEGER)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE new_id UUID; selected_count INTEGER;
BEGIN
  IF p_requested_by IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'Invalid pilot request';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('company_enrichment_jobs'));
  IF EXISTS (SELECT 1 FROM company_enrichment_jobs WHERE status IN ('queued', 'running')) THEN
    RAISE EXCEPTION 'An enrichment pilot is already running' USING ERRCODE = '23505';
  END IF;
  INSERT INTO company_enrichment_jobs(requested_by) VALUES (p_requested_by) RETURNING id INTO new_id;
  INSERT INTO company_enrichment_tasks(job_id, company_number)
  SELECT new_id, b.company_number FROM companies_house_businesses b
  WHERE NOT EXISTS (
    SELECT 1 FROM company_enrichment_tasks t
    WHERE t.company_number = b.company_number AND t.status = 'completed'
  )
  ORDER BY b.company_number LIMIT p_limit;
  GET DIAGNOSTICS selected_count = ROW_COUNT;
  UPDATE company_enrichment_jobs SET total = selected_count,
    status = CASE WHEN selected_count = 0 THEN 'completed' ELSE 'queued' END,
    finished_at = CASE WHEN selected_count = 0 THEN NOW() ELSE NULL END
  WHERE id = new_id;
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION claim_company_enrichment_task()
RETURNS TABLE(task_id UUID, token UUID, company_number TEXT, company_name TEXT, registered_town TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE active_job UUID; chosen_task UUID; new_token UUID := gen_random_uuid();
BEGIN
  SELECT j.id INTO active_job FROM company_enrichment_jobs j
    WHERE j.status IN ('queued', 'running') ORDER BY j.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF active_job IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM company_enrichment_tasks t
    WHERE t.job_id = active_job AND t.status = 'processing' AND t.lease_until > NOW()) THEN RETURN; END IF;
  SELECT t.id INTO chosen_task FROM company_enrichment_tasks t
    WHERE t.job_id = active_job AND (t.status = 'queued' OR (t.status = 'processing' AND t.lease_until <= NOW()))
    ORDER BY t.company_number LIMIT 1 FOR UPDATE;
  IF chosen_task IS NULL THEN RETURN; END IF;
  UPDATE company_enrichment_tasks SET status = 'processing', lease_token = new_token, lease_until = NOW() + INTERVAL '15 minutes'
    WHERE id = chosen_task;
  UPDATE company_enrichment_jobs SET status = 'running' WHERE id = active_job;
  RETURN QUERY SELECT t.id, new_token, b.company_number, b.company_name, b.registered_town
    FROM company_enrichment_tasks t JOIN companies_house_businesses b ON b.company_number = t.company_number
    WHERE t.id = chosen_task;
END $$;

CREATE OR REPLACE FUNCTION finish_company_enrichment_task(p_task_id UUID, p_token UUID, p_error TEXT, p_fatal BOOLEAN, p_candidates JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE task_job UUID;
BEGIN
  UPDATE company_enrichment_tasks SET status = CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
    error = LEFT(p_error, 1000), lease_token = NULL, lease_until = NULL
  WHERE id = p_task_id AND status = 'processing' AND lease_token = p_token
  RETURNING job_id INTO task_job;
  IF task_job IS NULL THEN RETURN FALSE; END IF;
  IF p_error IS NULL THEN
    INSERT INTO company_enrichment_candidates(company_number, website_url, search_url, search_title, search_description, contacts, pages, scrape_error)
    SELECT t.company_number, c.website_url, c.search_url, c.search_title, c.search_description, c.contacts, c.pages, c.scrape_error
    FROM company_enrichment_tasks t
    CROSS JOIN jsonb_to_recordset(p_candidates) AS c(
      website_url TEXT, search_url TEXT, search_title TEXT, search_description TEXT, contacts JSONB, pages JSONB, scrape_error TEXT
    )
    WHERE t.id = p_task_id
    ON CONFLICT (company_number, website_url) DO NOTHING;
  END IF;
  IF p_fatal THEN
    UPDATE company_enrichment_jobs SET status = 'failed', error = LEFT(p_error, 1000), finished_at = NOW() WHERE id = task_job;
  ELSIF NOT EXISTS (SELECT 1 FROM company_enrichment_tasks WHERE job_id = task_job AND status IN ('queued', 'processing')) THEN
    UPDATE company_enrichment_jobs SET status = 'completed', finished_at = NOW() WHERE id = task_job;
  END IF;
  RETURN TRUE;
END $$;

REVOKE ALL ON FUNCTION create_company_enrichment_job(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_company_enrichment_task() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finish_company_enrichment_task(UUID, UUID, TEXT, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_company_enrichment_job(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION claim_company_enrichment_task() TO service_role;
GRANT EXECUTE ON FUNCTION finish_company_enrichment_task(UUID, UUID, TEXT, BOOLEAN, JSONB) TO service_role;
