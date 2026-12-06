ALTER TABLE public.websites
  ADD COLUMN IF NOT EXISTS llms_txt TEXT;
