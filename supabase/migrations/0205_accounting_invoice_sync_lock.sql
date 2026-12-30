ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS external_invoice_sync_started_at TIMESTAMPTZ;
