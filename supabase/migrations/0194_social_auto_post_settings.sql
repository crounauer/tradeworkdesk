ALTER TABLE public.social_accounts
  ADD COLUMN IF NOT EXISTS auto_post_requires_approval BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_post_mode TEXT NOT NULL DEFAULT 'immediate';

ALTER TABLE public.platform_social_accounts
  ADD COLUMN IF NOT EXISTS auto_post_requires_approval BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_post_mode TEXT NOT NULL DEFAULT 'immediate';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'social_accounts_auto_post_mode_check'
      AND conrelid = 'public.social_accounts'::regclass
  ) THEN
    ALTER TABLE public.social_accounts
      ADD CONSTRAINT social_accounts_auto_post_mode_check
      CHECK (auto_post_mode IN ('immediate', 'scheduled'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'platform_social_accounts_auto_post_mode_check'
      AND conrelid = 'public.platform_social_accounts'::regclass
  ) THEN
    ALTER TABLE public.platform_social_accounts
      ADD CONSTRAINT platform_social_accounts_auto_post_mode_check
      CHECK (auto_post_mode IN ('immediate', 'scheduled'));
  END IF;
END
$$;
