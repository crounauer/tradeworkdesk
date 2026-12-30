CREATE TABLE IF NOT EXISTS accounting_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('zoho_invoice', 'xero', 'quickbooks')),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS accounting_oauth_states_expiry
  ON accounting_oauth_states (expires_at);

ALTER TABLE accounting_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON accounting_oauth_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON accounting_oauth_states TO service_role;
