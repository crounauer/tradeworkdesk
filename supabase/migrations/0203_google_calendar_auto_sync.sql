ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS google_calendar_auto_sync BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE company_settings
SET google_calendar_auto_sync = TRUE
WHERE google_calendar_enabled = TRUE
  AND google_calendar_auto_sync = FALSE;
