CREATE UNIQUE INDEX IF NOT EXISTS social_accounts_non_google_page_unique
  ON public.social_accounts (tenant_id, platform, page_id)
  WHERE platform <> 'google_business' AND page_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS platform_social_accounts_non_google_page_unique
  ON public.platform_social_accounts (platform, page_id)
  WHERE platform <> 'google_business' AND page_id IS NOT NULL;

DROP INDEX IF EXISTS public.social_accounts_tenant_platform_page_unique;
DROP INDEX IF EXISTS public.platform_social_accounts_platform_page_unique;

CREATE UNIQUE INDEX IF NOT EXISTS social_accounts_google_location_unique
  ON public.social_accounts (tenant_id, page_id, instagram_business_id)
  WHERE platform = 'google_business'
    AND page_id IS NOT NULL
    AND instagram_business_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS platform_social_accounts_google_location_unique
  ON public.platform_social_accounts (page_id, instagram_business_id)
  WHERE platform = 'google_business'
    AND page_id IS NOT NULL
    AND instagram_business_id IS NOT NULL;
