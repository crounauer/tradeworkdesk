CREATE OR REPLACE FUNCTION public.preserve_job_appliances_on_move()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.property_id IS NOT DISTINCT FROM NEW.property_id OR NOT OLD.is_active THEN
    RETURN NEW;
  END IF;

  -- Prevent jobs or assignments changing while implicit assignments are captured.
  LOCK TABLE public.jobs IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.job_appliances IN SHARE ROW EXCLUSIVE MODE;

  INSERT INTO public.job_appliances (tenant_id, job_id, appliance_id)
  SELECT OLD.tenant_id, j.id, a.id
  FROM public.jobs j
  JOIN public.appliances a
    ON a.tenant_id = OLD.tenant_id
    AND a.property_id = OLD.property_id
    AND a.is_active
  WHERE j.tenant_id = OLD.tenant_id
    AND j.property_id = OLD.property_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.job_appliances ja
      WHERE ja.job_id = j.id AND ja.tenant_id = OLD.tenant_id
    )
  ON CONFLICT (job_id, appliance_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'preserve_job_appliances_on_move'
      AND tgrelid = 'public.appliances'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER preserve_job_appliances_on_move
      BEFORE UPDATE OF property_id ON public.appliances
      FOR EACH ROW EXECUTE FUNCTION public.preserve_job_appliances_on_move();
  END IF;
END;
$$;
