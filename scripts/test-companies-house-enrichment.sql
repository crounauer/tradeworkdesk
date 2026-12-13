-- Run against an isolated database: pg_virtualenv psql -v ON_ERROR_STOP=1 -f scripts/test-companies-house-enrichment.sql
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
\i supabase/migrations/0181_companies_house_businesses.sql
\i supabase/migrations/0182_companies_house_enrichment.sql
\i supabase/migrations/0182_companies_house_enrichment.sql
INSERT INTO companies_house_businesses(company_number, company_name, company_status, source_data)
VALUES ('00000001', 'First', 'Active', '{}'), ('00000002', 'Second', 'Active', '{}');
INSERT INTO company_enrichment_candidates(company_number, website_url, search_url, status)
VALUES ('00000001', 'https://previous.example/', 'https://previous.example/', 'approved');
\i supabase/migrations/0183_overture_company_enrichment.sql
\i supabase/migrations/0183_overture_company_enrichment.sql
\i supabase/migrations/0184_overture_extraction_jobs.sql
\i supabase/migrations/0184_overture_extraction_jobs.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM company_enrichment_candidates WHERE website_url = 'https://previous.example/'
    AND source = 'brave' AND source_id = 'https://previous.example/' AND status = 'approved') THEN
    RAISE EXCEPTION 'Existing approved candidate was not preserved';
  END IF;
END $$;
DO $$
DECLARE job UUID; claimed RECORD; reclaimed RECORD; first_snapshot UUID; second_snapshot UUID; ok BOOLEAN;
BEGIN
  IF has_table_privilege('authenticated', 'overture_extraction_jobs', 'SELECT')
    OR has_function_privilege('anon', 'request_overture_extraction(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'claim_overture_extraction()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Extraction control exposed';
  END IF;
  job := request_overture_extraction('11111111-1111-4111-8111-111111111111');
  BEGIN
    PERFORM request_overture_extraction('11111111-1111-4111-8111-111111111111');
    RAISE EXCEPTION 'Duplicate extraction accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  SELECT * INTO claimed FROM claim_overture_extraction();
  IF claimed.job_id <> job OR EXISTS (SELECT 1 FROM claim_overture_extraction()) THEN
    RAISE EXCEPTION 'Extraction lease not exclusive';
  END IF;
  IF NOT pulse_overture_worker(job, claimed.token, 'Scanning', 0) THEN RAISE EXCEPTION 'Heartbeat rejected'; END IF;
  first_snapshot := begin_overture_extraction_import(job, claimed.token, '2026-11-18.0');
  UPDATE overture_extraction_jobs SET lease_until = NOW() - INTERVAL '1 second' WHERE id = job;
  SELECT * INTO reclaimed FROM claim_overture_extraction();
  IF reclaimed.job_id <> job OR reclaimed.token = claimed.token THEN RAISE EXCEPTION 'Lease did not recover'; END IF;
  IF finish_overture_extraction(job, claimed.token, NULL, 0) THEN RAISE EXCEPTION 'Stale worker completed extraction'; END IF;
  second_snapshot := begin_overture_extraction_import(job, reclaimed.token, '2026-11-18.0');
  ok := finish_overture_extraction(job, reclaimed.token, NULL, 2);
  IF NOT ok OR (SELECT status FROM overture_company_imports WHERE id = first_snapshot) <> 'loading'
    OR (SELECT status FROM overture_company_imports WHERE id = second_snapshot) <> 'completed'
    OR (SELECT matches_count FROM overture_extraction_jobs WHERE id = job) <> 2 THEN
    RAISE EXCEPTION 'Snapshot was not completed safely';
  END IF;
  job := request_overture_extraction('11111111-1111-4111-8111-111111111111');
  SELECT * INTO claimed FROM claim_overture_extraction();
  ok := finish_overture_extraction(job, claimed.token, 'Network failure', 0);
  IF NOT ok OR (SELECT error FROM overture_extraction_jobs WHERE id = job) <> 'Network failure' THEN
    RAISE EXCEPTION 'Extraction failure not recorded';
  END IF;
  DELETE FROM overture_extraction_jobs;
  DELETE FROM overture_company_imports WHERE id IN (first_snapshot, second_snapshot);
END $$;
DELETE FROM company_enrichment_candidates WHERE website_url = 'https://previous.example/';
DO $$
DECLARE job UUID; next_job UUID; task RECORD; second_task RECORD; reclaimed RECORD; ok BOOLEAN;
BEGIN
  IF has_table_privilege('anon', 'company_enrichment_candidates', 'SELECT')
     OR has_table_privilege('authenticated', 'overture_company_matches', 'SELECT')
     OR has_function_privilege('authenticated', 'claim_company_enrichment_task()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'claim_company_enrichment_task_v2()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Private data or worker function exposed';
  END IF;
  job := create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100);
  IF (SELECT total FROM company_enrichment_jobs WHERE id = job) <> 2 THEN RAISE EXCEPTION 'Incorrect job total'; END IF;
  INSERT INTO overture_company_imports(id, release) VALUES ('44444444-4444-4444-8444-444444444444', '2026-10-21.0');
  BEGIN
    PERFORM create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100);
    RAISE EXCEPTION 'Concurrent job was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  SELECT * INTO task FROM claim_company_enrichment_task();
  IF task.company_number <> '00000001' THEN RAISE EXCEPTION 'Incorrect first task'; END IF;
  IF EXISTS(SELECT 1 FROM claim_company_enrichment_task_v2()) THEN RAISE EXCEPTION 'Overlapping claim'; END IF;
  ok := finish_company_enrichment_task(task.task_id, gen_random_uuid(), NULL, false, '[]');
  IF ok THEN RAISE EXCEPTION 'Invalid lease accepted'; END IF;
  ok := finish_company_enrichment_task(task.task_id, task.token, NULL, false,
    '[{"website_url":"https://example.com/","search_url":"https://example.com/contact","search_title":"Example","search_description":"","contacts":[],"pages":[],"scrape_error":null}]');
  IF NOT ok THEN RAISE EXCEPTION 'Valid completion rejected'; END IF;
  IF (SELECT status FROM company_enrichment_candidates LIMIT 1) <> 'pending' THEN RAISE EXCEPTION 'Candidate bypassed review'; END IF;
  UPDATE company_enrichment_candidates SET status = 'approved';
  SELECT * INTO second_task FROM claim_company_enrichment_task_v2();
  UPDATE company_enrichment_tasks SET lease_until = NOW() - INTERVAL '1 second' WHERE id = second_task.task_id;
  SELECT * INTO reclaimed FROM claim_company_enrichment_task_v2();
  IF reclaimed.task_id <> second_task.task_id OR reclaimed.token = second_task.token THEN RAISE EXCEPTION 'Lease did not recover'; END IF;
  ok := finish_company_enrichment_task(second_task.task_id, second_task.token, NULL, false, '[]');
  IF ok THEN RAISE EXCEPTION 'Expired lease accepted'; END IF;
  ok := finish_company_enrichment_task(reclaimed.task_id, reclaimed.token, 'Brave Search returned HTTP 429', true, '[]');
  IF NOT ok OR (SELECT status FROM company_enrichment_jobs WHERE id = job) <> 'failed' THEN RAISE EXCEPTION 'Fatal failure not recorded'; END IF;
  next_job := create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100);
  IF (SELECT total FROM company_enrichment_jobs WHERE id = next_job) <> 1 THEN RAISE EXCEPTION 'Failed task not retried'; END IF;
  SELECT * INTO task FROM claim_company_enrichment_task_v2();
  IF task.company_number <> '00000002' THEN RAISE EXCEPTION 'Incorrect retry task'; END IF;
  PERFORM finish_company_enrichment_task(task.task_id, task.token, NULL, false, '[]');
  IF (SELECT status FROM company_enrichment_jobs WHERE id = next_job) <> 'completed' THEN RAISE EXCEPTION 'Job did not complete'; END IF;
  IF (SELECT status FROM company_enrichment_candidates LIMIT 1) <> 'approved' THEN RAISE EXCEPTION 'Review was changed'; END IF;
  BEGIN
    PERFORM create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100, 'overture');
    RAISE EXCEPTION 'Missing import was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'No completed Overture import' THEN RAISE; END IF;
  END;
  INSERT INTO overture_company_imports(id, release, status, completed_at)
  VALUES ('33333333-3333-4333-8333-333333333333', '2026-11-18.0', 'completed', NOW());
  INSERT INTO overture_company_matches(import_id, company_number, place_id, candidate)
  VALUES ('33333333-3333-4333-8333-333333333333', '00000001', 'place-1', '{}');
  next_job := create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100, 'overture');
  IF (SELECT total FROM company_enrichment_jobs WHERE id = next_job) <> 1 THEN RAISE EXCEPTION 'Overture selection ignored snapshot or source'; END IF;
  IF EXISTS (SELECT 1 FROM claim_company_enrichment_task()) THEN RAISE EXCEPTION 'Legacy worker claimed Overture job'; END IF;
  SELECT * INTO task FROM claim_company_enrichment_task_v2();
  IF task.source <> 'overture' OR task.overture_import_id <> '33333333-3333-4333-8333-333333333333' THEN
    RAISE EXCEPTION 'Incorrect Overture snapshot';
  END IF;
  PERFORM finish_company_enrichment_task(task.task_id, task.token, NULL, false,
    '[{"source_id":"place-1","source_details":{"release":"2026-11-18.0"},"website_url":null,"search_url":"https://docs.overturemaps.org/guides/places/","search_title":"First","search_description":"","contacts":[{"type":"phone","value":"123"}],"pages":[],"scrape_error":null},{"source_id":"place-2","website_url":"https://example.com/","search_url":"https://docs.overturemaps.org/guides/places/","search_title":"First","search_description":"","contacts":[],"pages":[],"scrape_error":null}]');
  IF (SELECT status FROM company_enrichment_candidates WHERE source = 'overture' AND source_id = 'place-1') <> 'pending'
     OR (SELECT website_url FROM company_enrichment_candidates WHERE source = 'overture' AND source_id = 'place-1') IS NOT NULL THEN
    RAISE EXCEPTION 'Overture contact-only candidate was not held for review';
  END IF;
  IF (SELECT count(*) FROM company_enrichment_candidates WHERE website_url = 'https://example.com/') <> 2 THEN
    RAISE EXCEPTION 'Suggestions from different sources cannot share a website';
  END IF;
  IF (SELECT status FROM company_enrichment_candidates WHERE source = 'brave') <> 'approved' THEN RAISE EXCEPTION 'Existing review was changed'; END IF;
  INSERT INTO companies_house_businesses(company_number, company_name, company_status, source_data)
    SELECT lpad(n::text, 8, '0'), 'Company ' || n, 'Active', '{}'::jsonb FROM generate_series(3, 107) n;
  BEGIN
    PERFORM create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 101);
    RAISE EXCEPTION 'Pilot limit was not enforced';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid pilot request' THEN RAISE; END IF;
  END;
  next_job := create_company_enrichment_job('11111111-1111-4111-8111-111111111111', 100);
  IF (SELECT total FROM company_enrichment_jobs WHERE id = next_job) <> 100
     OR (SELECT count(*) FROM company_enrichment_tasks WHERE job_id = next_job) <> 100 THEN
    RAISE EXCEPTION 'Pilot did not select exactly 100 companies';
  END IF;
END $$;
