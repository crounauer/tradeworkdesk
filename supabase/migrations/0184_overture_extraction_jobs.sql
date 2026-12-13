CREATE TABLE IF NOT EXISTS overture_extraction_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  progress TEXT NOT NULL DEFAULT 'Waiting for local worker',
  matches_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  import_id UUID REFERENCES overture_company_imports(id),
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_overture_extraction_one_active
  ON overture_extraction_jobs ((true)) WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS overture_extraction_worker (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE overture_extraction_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE overture_extraction_worker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE overture_extraction_jobs, overture_extraction_worker FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE overture_extraction_jobs, overture_extraction_worker TO service_role;

CREATE OR REPLACE FUNCTION request_overture_extraction(p_requested_by UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE job_id UUID;
BEGIN
  IF p_requested_by IS NULL THEN RAISE EXCEPTION 'Authenticated user required'; END IF;
  INSERT INTO overture_extraction_jobs(requested_by) VALUES (p_requested_by) RETURNING id INTO job_id;
  RETURN job_id;
END $$;

CREATE OR REPLACE FUNCTION claim_overture_extraction()
RETURNS TABLE(job_id UUID, token UUID) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE chosen UUID; new_token UUID := gen_random_uuid();
BEGIN
  SELECT j.id INTO chosen FROM overture_extraction_jobs j
    WHERE j.status = 'queued' OR (j.status = 'running' AND j.lease_until <= NOW())
    ORDER BY j.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF chosen IS NULL THEN RETURN; END IF;
  UPDATE overture_extraction_jobs SET status = 'running', started_at = NOW(), lease_token = new_token,
    lease_until = NOW() + INTERVAL '5 minutes', import_id = NULL, matches_count = 0, error = NULL,
    progress = 'Loading companies' WHERE id = chosen;
  RETURN QUERY SELECT chosen, new_token;
END $$;

CREATE OR REPLACE FUNCTION pulse_overture_worker(p_job_id UUID, p_token UUID, p_progress TEXT, p_matches_count INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO overture_extraction_worker(id, last_seen_at) VALUES (TRUE, NOW())
    ON CONFLICT (id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
  IF p_job_id IS NULL AND p_token IS NULL THEN RETURN TRUE; END IF;
  IF p_job_id IS NULL OR p_token IS NULL OR p_matches_count IS NULL OR p_matches_count < 0 THEN
    RAISE EXCEPTION 'Invalid worker heartbeat';
  END IF;
  UPDATE overture_extraction_jobs SET lease_until = NOW() + INTERVAL '5 minutes',
    progress = LEFT(COALESCE(p_progress, ''), 200), matches_count = p_matches_count
  WHERE id = p_job_id AND status = 'running' AND lease_token = p_token AND lease_until > NOW();
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION begin_overture_extraction_import(p_job_id UUID, p_token UUID, p_release TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE snapshot UUID := gen_random_uuid();
BEGIN
  IF p_release IS NULL OR p_release !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]+$' THEN
    RAISE EXCEPTION 'Invalid Overture release';
  END IF;
  PERFORM 1 FROM overture_extraction_jobs
    WHERE id = p_job_id AND status = 'running' AND lease_token = p_token AND lease_until > NOW()
      AND import_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Extraction lease expired or import already started'; END IF;
  INSERT INTO overture_company_imports(id, release) VALUES (snapshot, p_release);
  UPDATE overture_extraction_jobs SET import_id = snapshot WHERE id = p_job_id;
  RETURN snapshot;
END $$;

CREATE OR REPLACE FUNCTION finish_overture_extraction(p_job_id UUID, p_token UUID, p_error TEXT, p_matches_count INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE snapshot UUID;
BEGIN
  IF p_matches_count IS NULL OR p_matches_count < 0 THEN RAISE EXCEPTION 'Invalid match count'; END IF;
  SELECT import_id INTO snapshot FROM overture_extraction_jobs
    WHERE id = p_job_id AND status = 'running' AND lease_token = p_token AND lease_until > NOW() FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF p_error IS NULL THEN
    UPDATE overture_company_imports SET status = 'completed', completed_at = NOW()
      WHERE id = snapshot AND status = 'loading';
    IF NOT FOUND THEN RAISE EXCEPTION 'Extraction snapshot is missing or already completed'; END IF;
  END IF;
  UPDATE overture_extraction_jobs SET status = CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
    progress = CASE WHEN p_error IS NULL THEN 'Snapshot ready for review pilot' ELSE 'Extraction failed' END,
    error = LEFT(p_error, 1000), matches_count = p_matches_count, finished_at = NOW(), lease_token = NULL, lease_until = NULL
  WHERE id = p_job_id;
  RETURN TRUE;
END $$;

REVOKE ALL ON FUNCTION request_overture_extraction(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_overture_extraction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pulse_overture_worker(UUID, UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION begin_overture_extraction_import(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finish_overture_extraction(UUID, UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION request_overture_extraction(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION claim_overture_extraction() TO service_role;
GRANT EXECUTE ON FUNCTION pulse_overture_worker(UUID, UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION begin_overture_extraction_import(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION finish_overture_extraction(UUID, UUID, TEXT, INTEGER) TO service_role;
