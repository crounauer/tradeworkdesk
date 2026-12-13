-- Upgrade the existing private Brave enrichment tables without losing reviews.
ALTER TABLE company_enrichment_jobs
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'brave',
  ADD COLUMN IF NOT EXISTS overture_import_id UUID;
ALTER TABLE company_enrichment_candidates
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'brave',
  ADD COLUMN IF NOT EXISTS source_id TEXT,
  ADD COLUMN IF NOT EXISTS source_details JSONB;
ALTER TABLE company_enrichment_candidates ALTER COLUMN website_url DROP NOT NULL;
UPDATE company_enrichment_candidates SET source_id = website_url WHERE source_id IS NULL AND source = 'brave';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'company_enrichment_jobs'::regclass AND conname = 'company_enrichment_jobs_source_check') THEN
    ALTER TABLE company_enrichment_jobs ADD CONSTRAINT company_enrichment_jobs_source_check CHECK (source IN ('brave', 'overture'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'company_enrichment_candidates'::regclass AND conname = 'company_enrichment_candidates_source_check') THEN
    ALTER TABLE company_enrichment_candidates ADD CONSTRAINT company_enrichment_candidates_source_check CHECK (source IN ('brave', 'overture'));
  END IF;
END $$;

-- A Brave and an Overture suggestion may legitimately share the same website.
ALTER TABLE company_enrichment_candidates DROP CONSTRAINT IF EXISTS company_enrichment_candidates_company_number_website_url_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_company_enrichment_candidate_source
  ON company_enrichment_candidates(company_number, source, source_id);

CREATE TABLE IF NOT EXISTS overture_company_imports (
  id UUID PRIMARY KEY,
  release TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'loading' CHECK (status IN ('loading', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS overture_company_matches (
  import_id UUID NOT NULL REFERENCES overture_company_imports(id),
  company_number TEXT NOT NULL REFERENCES companies_house_businesses(company_number),
  place_id TEXT NOT NULL,
  candidate JSONB NOT NULL,
  PRIMARY KEY (import_id, company_number, place_id)
);
ALTER TABLE overture_company_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE overture_company_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE overture_company_imports, overture_company_matches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE overture_company_imports, overture_company_matches TO service_role;

CREATE OR REPLACE FUNCTION create_company_enrichment_job(p_requested_by UUID, p_limit INTEGER, p_source TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE new_id UUID; selected_count INTEGER; snapshot_id UUID;
BEGIN
  IF p_requested_by IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_source IS NULL OR p_source NOT IN ('brave', 'overture') THEN
    RAISE EXCEPTION 'Invalid pilot request';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('company_enrichment_jobs'));
  IF EXISTS (SELECT 1 FROM company_enrichment_jobs WHERE status IN ('queued', 'running')) THEN
    RAISE EXCEPTION 'An enrichment pilot is already running' USING ERRCODE = '23505';
  END IF;
  IF p_source = 'overture' THEN
    SELECT id INTO snapshot_id FROM overture_company_imports WHERE status = 'completed' ORDER BY completed_at DESC, id LIMIT 1;
    IF snapshot_id IS NULL THEN RAISE EXCEPTION 'No completed Overture import'; END IF;
  END IF;
  INSERT INTO company_enrichment_jobs(requested_by, source, overture_import_id) VALUES (p_requested_by, p_source, snapshot_id) RETURNING id INTO new_id;
  INSERT INTO company_enrichment_tasks(job_id, company_number)
  SELECT new_id, b.company_number FROM companies_house_businesses b
  WHERE (p_source = 'brave' OR EXISTS (
    SELECT 1 FROM overture_company_matches m WHERE m.import_id = snapshot_id AND m.company_number = b.company_number
  )) AND NOT EXISTS (
    SELECT 1 FROM company_enrichment_tasks t JOIN company_enrichment_jobs j ON j.id = t.job_id
    WHERE t.company_number = b.company_number AND t.status = 'completed' AND j.source = p_source
      AND (p_source = 'brave' OR j.overture_import_id = snapshot_id)
  )
  ORDER BY b.company_number LIMIT p_limit;
  GET DIAGNOSTICS selected_count = ROW_COUNT;
  UPDATE company_enrichment_jobs SET total = selected_count,
    status = CASE WHEN selected_count = 0 THEN 'completed' ELSE 'queued' END,
    finished_at = CASE WHEN selected_count = 0 THEN NOW() ELSE NULL END
  WHERE id = new_id;
  RETURN new_id;
END $$;

-- Preserve the original two-argument RPC for older clients.
CREATE OR REPLACE FUNCTION create_company_enrichment_job(p_requested_by UUID, p_limit INTEGER)
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT create_company_enrichment_job(p_requested_by, p_limit, 'brave');
$$;

CREATE OR REPLACE FUNCTION claim_company_enrichment_task_v2()
RETURNS TABLE(task_id UUID, token UUID, company_number TEXT, company_name TEXT, registered_town TEXT, source TEXT, overture_import_id UUID)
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
  RETURN QUERY SELECT t.id, new_token, b.company_number, b.company_name, b.registered_town, j.source, j.overture_import_id
    FROM company_enrichment_tasks t JOIN companies_house_businesses b ON b.company_number = t.company_number
    JOIN company_enrichment_jobs j ON j.id = t.job_id WHERE t.id = chosen_task;
END $$;

-- Older workers must not mistake Overture tasks for Brave tasks.
CREATE OR REPLACE FUNCTION claim_company_enrichment_task()
RETURNS TABLE(task_id UUID, token UUID, company_number TEXT, company_name TEXT, registered_town TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE active_job UUID; chosen_task UUID; new_token UUID := gen_random_uuid();
BEGIN
  SELECT j.id INTO active_job FROM company_enrichment_jobs j
    WHERE j.status IN ('queued', 'running') AND j.source = 'brave' ORDER BY j.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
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
    FROM company_enrichment_tasks t JOIN companies_house_businesses b ON b.company_number = t.company_number WHERE t.id = chosen_task;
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
    INSERT INTO company_enrichment_candidates(company_number, source, source_id, source_details, website_url, search_url, search_title, search_description, contacts, pages, scrape_error)
    SELECT t.company_number, j.source, COALESCE(c.source_id, c.website_url), c.source_details, c.website_url, c.search_url, c.search_title, c.search_description, c.contacts, c.pages, c.scrape_error
    FROM company_enrichment_tasks t JOIN company_enrichment_jobs j ON j.id = t.job_id
    CROSS JOIN jsonb_to_recordset(p_candidates) AS c(
      source_id TEXT, source_details JSONB, website_url TEXT, search_url TEXT, search_title TEXT, search_description TEXT, contacts JSONB, pages JSONB, scrape_error TEXT
    ) WHERE t.id = p_task_id
    ON CONFLICT (company_number, source, source_id) DO NOTHING;
  END IF;
  IF p_fatal THEN
    UPDATE company_enrichment_jobs SET status = 'failed', error = LEFT(p_error, 1000), finished_at = NOW() WHERE id = task_job;
  ELSIF NOT EXISTS (SELECT 1 FROM company_enrichment_tasks WHERE job_id = task_job AND status IN ('queued', 'processing')) THEN
    UPDATE company_enrichment_jobs SET status = 'completed', finished_at = NOW() WHERE id = task_job;
  END IF;
  RETURN TRUE;
END $$;

REVOKE ALL ON FUNCTION create_company_enrichment_job(UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_company_enrichment_task_v2() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_company_enrichment_job(UUID, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION claim_company_enrichment_task_v2() TO service_role;
