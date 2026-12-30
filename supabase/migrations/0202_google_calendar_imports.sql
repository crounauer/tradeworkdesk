ALTER TABLE google_calendar_events
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'export';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'google_calendar_events_origin_valid'
      AND conrelid = 'google_calendar_events'::regclass
  ) THEN
    ALTER TABLE google_calendar_events
      ADD CONSTRAINT google_calendar_events_origin_valid
      CHECK (origin IN ('export', 'import'));
  END IF;
END;
$$;
