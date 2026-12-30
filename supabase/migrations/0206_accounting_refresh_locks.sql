ALTER TABLE accounting_integrations
  ADD COLUMN IF NOT EXISTS token_refresh_started_at TIMESTAMPTZ;
