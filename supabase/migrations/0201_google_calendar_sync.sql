CREATE TABLE IF NOT EXISTS google_calendar_connections (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  connected_email TEXT,
  connected_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sync_at TIMESTAMPTZ,
  last_error TEXT
);

ALTER TABLE google_calendar_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON google_calendar_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON google_calendar_connections TO service_role;

CREATE TABLE IF NOT EXISTS google_calendar_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS google_calendar_oauth_states_expiry
  ON google_calendar_oauth_states (expires_at);

ALTER TABLE google_calendar_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON google_calendar_oauth_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON google_calendar_oauth_states TO service_role;

CREATE TABLE IF NOT EXISTS google_calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  visit_id UUID,
  google_event_id TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, google_event_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS google_calendar_events_schedule
  ON google_calendar_events (
    tenant_id,
    job_id,
    COALESCE(visit_id, '00000000-0000-0000-0000-000000000000'::UUID)
  );

CREATE INDEX IF NOT EXISTS google_calendar_events_job
  ON google_calendar_events (tenant_id, job_id);

ALTER TABLE google_calendar_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON google_calendar_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON google_calendar_events TO service_role;

CREATE OR REPLACE FUNCTION complete_google_calendar_connection(
  p_state_hash TEXT,
  p_tenant_id UUID,
  p_user_id UUID,
  p_refresh_token TEXT,
  p_connected_email TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM 1
  FROM google_calendar_oauth_states
  WHERE state_hash = p_state_hash
    AND tenant_id = p_tenant_id
    AND user_id = p_user_id
    AND expires_at > NOW()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  INSERT INTO google_calendar_connections (
    tenant_id, refresh_token, connected_email, connected_by
  )
  VALUES (
    p_tenant_id, p_refresh_token, p_connected_email, p_user_id
  )
  ON CONFLICT (tenant_id) DO UPDATE
    SET refresh_token = EXCLUDED.refresh_token,
        connected_email = EXCLUDED.connected_email,
        connected_by = EXCLUDED.connected_by,
        connected_at = NOW(),
        updated_at = NOW(),
        last_error = NULL;

  DELETE FROM google_calendar_oauth_states WHERE state_hash = p_state_hash;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION complete_google_calendar_connection(TEXT, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION complete_google_calendar_connection(TEXT, UUID, UUID, TEXT, TEXT)
  TO service_role;
