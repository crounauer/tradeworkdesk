CREATE UNIQUE INDEX IF NOT EXISTS websites_tenant_id_id_unique ON websites (tenant_id, id);

CREATE TABLE IF NOT EXISTS website_google_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  website_id UUID NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('analytics', 'search_console')),
  refresh_token TEXT NOT NULL,
  selected_property TEXT,
  connected_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, website_id, provider),
  FOREIGN KEY (tenant_id, website_id) REFERENCES websites(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE website_google_connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS website_google_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  website_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('analytics', 'search_console')),
  verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (tenant_id, website_id) REFERENCES websites(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS website_google_oauth_states_expiry
  ON website_google_oauth_states (expires_at);

ALTER TABLE website_google_oauth_states ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION complete_website_google_connection(
  p_state_hash TEXT, p_tenant_id UUID, p_website_id UUID, p_user_id UUID, p_refresh_token TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_provider TEXT;
BEGIN
  SELECT provider INTO selected_provider
  FROM website_google_oauth_states
  WHERE state_hash = p_state_hash AND tenant_id = p_tenant_id AND website_id = p_website_id
    AND user_id = p_user_id AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO website_google_connections (tenant_id, website_id, provider, refresh_token, connected_by)
  VALUES (p_tenant_id, p_website_id, selected_provider, p_refresh_token, p_user_id)
  ON CONFLICT (tenant_id, website_id, provider) DO UPDATE
    SET refresh_token = EXCLUDED.refresh_token, connected_by = EXCLUDED.connected_by,
        selected_property = NULL, connected_at = now(), updated_at = now();

  DELETE FROM website_google_oauth_states WHERE state_hash = p_state_hash;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION disconnect_website_google_connection(
  p_tenant_id UUID, p_website_id UUID, p_provider TEXT
) RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM website_google_oauth_states
  WHERE tenant_id = p_tenant_id AND website_id = p_website_id AND provider = p_provider;
  DELETE FROM website_google_connections
  WHERE tenant_id = p_tenant_id AND website_id = p_website_id AND provider = p_provider;
END;
$$;

REVOKE ALL ON FUNCTION complete_website_google_connection(TEXT, UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION disconnect_website_google_connection(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION complete_website_google_connection(TEXT, UUID, UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION disconnect_website_google_connection(UUID, UUID, TEXT) TO service_role;
