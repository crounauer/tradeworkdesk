ALTER TABLE public.appliances
  ADD COLUMN IF NOT EXISTS burner_stage text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'appliances_burner_stage_check'
      AND conrelid = 'public.appliances'::regclass
  ) THEN
    ALTER TABLE public.appliances
      ADD CONSTRAINT appliances_burner_stage_check
      CHECK (burner_stage IN ('single', 'two', 'fully_modulating'));
  END IF;
END;
$$;
